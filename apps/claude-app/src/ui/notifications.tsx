import { useApp } from "../app";
import { useCollection } from "../lib/data";
import { clearFinished, interruptedLastTime, onJobFinished, type Job } from "../lib/jobs";
import { reminders } from "../lib/reminders";
import { cx, toast } from "./kit";
import { useJobs } from "./jobs";

const { useState, useEffect, useRef } = React;

interface Note { id: string; type: "notification"; kind: "job-done" | "job-error" | "info"; title: string; body?: string; href?: string; at: string; read: boolean }

function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "agora";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

/**
 * Central de notificações (sino no topo): tarefas em segundo plano em andamento, avisos de conclusão
 * (guardados para cada pessoa) e lembretes do dia calculados a partir da operação.
 */
export function NotificationCenter({ go }: { go: (hash: string) => void }) {
  const { p, clients, contents, plans } = useApp();
  const jobs = useJobs();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"notes" | "reminders">("notes");
  const box = useRef<HTMLDivElement>(null);
  const base = p.db && p.userId ? `data/users/${p.userId}` : null;
  const notes = useCollection<Note>(p.db, base, ["type", "==", "notification"]);
  const state = useCollection<{ id: string; dismissed?: string[] }>(p.db, base, ["type", "==", "reminder-state"]);
  const [localNotes, setLocalNotes] = useState<Note[]>([]); // sem login: só nesta sessão
  const dismissed = new Set(state.data[0]?.dismissed ?? []);

  async function addNote(n: Omit<Note, "id" | "type" | "at" | "read">) {
    const note: Note = { id: "n" + Date.now().toString(36), type: "notification", at: new Date().toISOString(), read: false, ...n };
    if (!base || !p.db) { setLocalNotes((x) => [note, ...x].slice(0, 50)); return; }
    try {
      await p.db.doc(`${base}/${note.id}`).set(note as unknown as Record<string, unknown>);
      // Guarda só as 50 mais recentes
      const old = [...notes.data].sort((a, b) => b.at.localeCompare(a.at)).slice(49);
      for (const o of old) await p.db.doc(`${base}/${o.id}`).delete().catch(() => {});
    } catch { setLocalNotes((x) => [note, ...x].slice(0, 50)); }
  }

  useEffect(() => {
    onJobFinished((j: Job) => {
      const text = `${j.label}: ${j.message ?? ""}`;
      if (j.status === "done") toast.ok(`✓ Pronto — ${text}`); else toast.err(`Falhou — ${text}`);
      void addNote({ kind: j.status === "done" ? "job-done" : "job-error", title: j.status === "done" ? `Pronto: ${j.label}` : `Falhou: ${j.label}`, body: j.message, href: j.href });
      try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("Social Mibia", { body: text }); } catch { /* sem notificação do sistema */ }
    });
    const lost = interruptedLastTime();
    if (lost.length) {
      for (const l of lost) void addNote({ kind: "job-error", title: `Interrompida: ${l.label}`, body: "A página foi fechada antes de terminar. Peça de novo.", href: l.href });
    }
  }, [base]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const allNotes = [...localNotes, ...notes.data].sort((a, b) => b.at.localeCompare(a.at));
  const unread = allNotes.filter((n) => !n.read).length;
  const running = jobs.filter((j) => j.status === "running");
  const rems = clients.loading || contents.loading ? [] : reminders(clients.data, contents.data, plans.data).filter((r) => !dismissed.has(r.key));
  const urgent = rems.filter((r) => r.tone !== "info").length;

  async function markAllRead() {
    setLocalNotes((x) => x.map((n) => ({ ...n, read: true })));
    if (!base || !p.db) return;
    for (const n of notes.data.filter((n) => !n.read)) await p.db.doc(`${base}/${n.id}`).update({ read: true }).catch(() => {});
  }
  async function dismiss(key: string) {
    if (!base || !p.db) return;
    const next = [...dismissed, key].slice(-300);
    await p.db.doc(`${base}/reminder-state`).set({ type: "reminder-state", dismissed: next }).catch(() => {});
  }
  async function clearNotes() {
    setLocalNotes([]); clearFinished();
    if (!base || !p.db) return;
    for (const n of notes.data) await p.db.doc(`${base}/${n.id}`).delete().catch(() => {});
  }
  function follow(href?: string) { if (href) { setOpen(false); go(href); } }
  function toggle() {
    const next = !open; setOpen(next);
    if (next) setTab(unread || running.length || !rems.length ? "notes" : "reminders");
  }
  useEffect(() => { if (open && tab === "notes" && unread) { const t = setTimeout(() => void markAllRead(), 1500); return () => clearTimeout(t); } }, [open, tab, unread]);

  const badge = unread + urgent;
  return (
    <div className="notif" ref={box}>
      <button className={cx("notif-btn", running.length > 0 && "notif-busy")} aria-expanded={open} aria-label={`Notificações${badge ? ` (${badge} novas)` : ""}`} onClick={toggle}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10.268 21a2 2 0 0 0 3.464 0" /><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" /></svg>
        {running.length > 0 && <span className="notif-spin" aria-hidden="true" />}
        {badge > 0 && <span className="notif-badge">{badge > 99 ? "99+" : badge}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notificações">
          <div className="notif-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "notes"} className={cx(tab === "notes" && "on")} onClick={() => setTab("notes")}>Notificações{unread ? <span className="tab-count">{unread}</span> : null}</button>
            <button role="tab" aria-selected={tab === "reminders"} className={cx(tab === "reminders" && "on")} onClick={() => setTab("reminders")}>Lembretes{rems.length ? <span className="tab-count">{rems.length}</span> : null}</button>
          </div>
          {tab === "notes" ? (
            <div className="notif-list">
              {running.map((j) => (
                <div key={j.id} className="notif-item notif-running">
                  <span className="notif-icon">⏳</span>
                  <div className="grow"><strong className="small">{j.label}</strong><p className="tiny muted">{j.step}</p></div>
                </div>
              ))}
              {allNotes.length === 0 && running.length === 0 && <p className="small muted notif-empty">Nada por aqui. Quando uma tarefa do Claude terminar (design, textos, pautas), o aviso aparece aqui.</p>}
              {allNotes.map((n) => (
                <button key={n.id} className={cx("notif-item", !n.read && "notif-unread")} onClick={() => follow(n.href)} disabled={!n.href}>
                  <span className={cx("notif-icon", n.kind === "job-error" && "text-bad")}>{n.kind === "job-done" ? "✓" : n.kind === "job-error" ? "!" : "•"}</span>
                  <div className="grow"><strong className="small">{n.title}</strong>{n.body && <p className="tiny muted">{n.body}</p>}</div>
                  <span className="tiny muted">{ago(n.at)}</span>
                </button>
              ))}
              {allNotes.length > 0 && <button className="link tiny notif-clear" onClick={clearNotes}>Limpar notificações</button>}
              <p className="tiny muted notif-foot">Tarefas rodam enquanto o Social Mibia estiver aberto no claude.ai.</p>
            </div>
          ) : (
            <div className="notif-list">
              {rems.length === 0 && <p className="small muted notif-empty">Sem lembretes agora. Aqui aparecem posts para publicar hoje e amanhã, atrasos, aprovações paradas e planejamentos pendentes.</p>}
              {rems.map((r) => (
                <div key={r.key} className="notif-item">
                  <span className={cx("notif-dot", `dot-${r.tone}`)} aria-hidden="true" />
                  <button className="grow notif-text" onClick={() => follow(r.href)}><strong className="small">{r.title}</strong>{r.detail && <p className="tiny muted">{r.detail}</p>}</button>
                  {base && <button className="link tiny" onClick={() => void dismiss(r.key)} title="Não mostrar mais este lembrete">ok</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
