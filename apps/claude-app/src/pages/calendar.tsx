import { FORMAT_LABELS } from "@mibia/core/planning-base";
import { KANBAN_COLUMNS } from "@mibia/core/workflow";
import { useApp } from "../app";
import { designFiles } from "../lib/ai";
import { audit, now } from "../lib/data";
import { loadBrandFonts } from "../lib/design";
import type { ClientFile, Content, ContentStatus } from "../lib/model";
import { dbErrorMessage } from "../lib/platform";
import { ClientAvatar } from "../ui/avatar";
import { Button, cx, Empty, Loading, toast } from "../ui/kit";
import { DesignThumb } from "./design";
import { FORMAT_CLASS } from "./plans";

const { useState, useEffect } = React;

const STAGES: { status: ContentStatus; label: string }[] = [{ status: "IDEA", label: "Pauta" }, ...KANBAN_COLUMNS];
const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** Arquivos e fontes de cada cliente que aparece no calendário (para as capas saírem fiéis). */
export function useClientAssets(clientIds: string[]) {
  const { p, clients } = useApp();
  const [files, setFiles] = useState<Record<string, ClientFile[]>>({});
  const [tick, setTick] = useState(0);
  const key = [...new Set(clientIds)].sort().join(",");
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of key.split(",").filter(Boolean)) {
        if (files[id] || !p.db) continue;
        try {
          const snap = await p.db.collection(`clients/${id}/files`).get();
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as ClientFile);
          const client = clients.data.find((c) => c.id === id);
          if (client) await loadBrandFonts(client.brand ?? {}, list.filter((f) => f.kind === "FONT"));
          if (!alive) return;
          setFiles((x) => ({ ...x, [id]: designFiles(list) }));
          setTick((n) => n + 1);
        } catch { /* sem acesso aos arquivos deste cliente */ }
      }
    })();
    return () => { alive = false; };
  }, [key]);
  return { files, tick };
}

/** Calendário de todos os posts: filtros por cliente, formato e etapa; visão de mês ou semana; arrastar muda a data. */
export function CalendarPage() {
  const { p, contents, clients, go } = useApp();
  const [view, setView] = useState<"month" | "week">(() => { try { return localStorage.getItem("mibia.calView") === "week" ? "week" : "month"; } catch { return "month"; } });
  const [anchor, setAnchor] = useState(() => new Date());
  const [client, setClient] = useState("");
  const [format, setFormat] = useState("");
  const [stages, setStages] = useState<Set<ContentStatus>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);

  const posts = contents.data.filter((c) => c.date && c.status !== "ARCHIVED" && (!client || c.clientId === client) && (!format || c.format === format) && (!stages.size || stages.has(c.status)));
  // Período visível
  let days: (Date | null)[] = [];
  if (view === "month") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const total = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
    days = [...Array(first.getDay()).fill(null), ...Array.from({ length: total }, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth(), i + 1))];
    while (days.length % 7) days.push(null);
  } else {
    const start = addDays(anchor, -anchor.getDay());
    days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }
  const visible = days.filter(Boolean).map((d) => iso(d!));
  const inView = posts.filter((c) => visible.includes(c.date!));
  const { files, tick } = useClientAssets(inView.filter((c) => c.designs?.length).map((c) => c.clientId));
  const today = iso(new Date());
  const label = view === "month" ? `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`
    : (() => { const a = days[0]!, b = days[6]!; return `${a.getDate()}/${a.getMonth() + 1} – ${b.getDate()}/${b.getMonth() + 1}/${b.getFullYear()}`; })();
  function move(n: number) {
    setAnchor(view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + n, 1) : addDays(anchor, 7 * n));
  }
  function chooseView(v: "month" | "week") { setView(v); try { localStorage.setItem("mibia.calView", v); } catch { /* sem armazenamento */ } }
  function open(c: Content) { go(c.status === "IDEA" && c.planId ? `plano-${c.planId}` : `producao-${c.id}`); }
  async function dropOn(day: string) {
    const c = posts.find((x) => x.id === dragId);
    setDragId(null); setOverDay(null);
    if (!c || c.date === day || !p.canWrite) return;
    const clash = contents.data.find((x) => x.id !== c.id && x.clientId === c.clientId && x.date === day && x.status !== "ARCHIVED");
    try {
      await p.db!.doc(`contents/${c.id}`).update({ date: day, updatedAt: now() });
      await audit(p.db, p.userId, "content.reschedule", "Content", `"${c.title}": ${c.date} → ${day}`, { entityId: c.id, clientId: c.clientId });
      toast.ok(`“${c.title}” movido para ${day.slice(8)}/${day.slice(5, 7)}.${clash ? ` Atenção: “${clash.title}” do mesmo cliente já está nesse dia.` : ""}`);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  const toggle = (s: ContentStatus) => { const n = new Set(stages); n.has(s) ? n.delete(s) : n.add(s); setStages(n); };
  const stageLabel = (s: ContentStatus) => STAGES.find((x) => x.status === s)?.label ?? s;
  const clientOf = (id: string) => clients.data.find((c) => c.id === id);

  if (contents.loading) return <Loading stale={contents.stale} />;
  const card = (c: Content, big: boolean) => (
    <button key={c.id} className={cx("calp", big && "calp-big", dragId === c.id && "calp-drag")} draggable={p.canWrite}
      onDragStart={() => setDragId(c.id)} onDragEnd={() => { setDragId(null); setOverDay(null); }} onClick={() => open(c)}
      title={`${clientOf(c.clientId)?.name ?? ""} · ${c.title} · ${stageLabel(c.status)}`}>
      {big && (c.designs?.length ? <DesignThumb design={c.designs[0]} files={files[c.clientId] ?? []} redraw={tick} className="calp-thumb" /> : <span className={"calp-ph " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>)}
      <span className="calp-row">
        <ClientAvatar client={clientOf(c.clientId)} size={big ? 20 : 16} />
        <span className={"fmt fmt-dot " + FORMAT_CLASS[c.format]} aria-label={FORMAT_LABELS[c.format]} />
        <span className="calp-title">{c.title}</span>
      </span>
      <span className={cx("calp-stage", `st-${c.status.toLowerCase()}`)}>{stageLabel(c.status)}</span>
    </button>
  );
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Calendário de posts</h1><p className="muted">Todos os posts de todos os clientes por data. Arraste um post para outro dia para mudar a data.</p></div>
        <div className="seg" role="group" aria-label="Visualização">
          <button className={cx("seg-btn", view === "month" && "seg-on")} aria-pressed={view === "month"} onClick={() => chooseView("month")}>Mês</button>
          <button className={cx("seg-btn", view === "week" && "seg-on")} aria-pressed={view === "week"} onClick={() => chooseView("week")}>Semana</button>
        </div>
      </div>
      <div className="cal-toolbar">
        <div className="row">
          <Button small variant="ghost" onClick={() => move(-1)} aria-label="Anterior">‹</Button>
          <strong className="cap cal-period">{label}</strong>
          <Button small variant="ghost" onClick={() => move(1)} aria-label="Próximo">›</Button>
          <Button small onClick={() => setAnchor(new Date())}>Hoje</Button>
        </div>
        <div className="row wrap">
          <select className="input input-narrow" aria-label="Filtrar cliente" value={client} onChange={(e) => setClient(e.target.value)}><option value="">Todos os clientes</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select className="input input-narrow" aria-label="Filtrar formato" value={format} onChange={(e) => setFormat(e.target.value)}><option value="">Todos os formatos</option>{Object.entries(FORMAT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
      </div>
      <div className="row wrap stage-chips" role="group" aria-label="Filtrar por etapa">
        {STAGES.map((s) => (
          <button key={s.status} className={cx("stage-chip", `st-${s.status.toLowerCase()}`, stages.has(s.status) && "stage-on")} aria-pressed={stages.has(s.status)} onClick={() => toggle(s.status)}>
            {s.label} <span className="tab-count">{posts.filter((c) => c.status === s.status && visible.includes(c.date!)).length + (stages.size && !stages.has(s.status) ? contents.data.filter((c) => c.status === s.status && c.date && visible.includes(c.date) && (!client || c.clientId === client) && (!format || c.format === format)).length : 0)}</span>
          </button>
        ))}
        {stages.size > 0 && <button className="link small" onClick={() => setStages(new Set())}>Mostrar todas</button>}
      </div>
      {view === "month" ? (
        <div className="cal-wrap">
          <div className="cal">
            {WEEK.map((d) => <div key={d} className="cal-head">{d}</div>)}
            {days.map((d, i) => {
              const day = d ? iso(d) : "";
              const list = d ? inView.filter((c) => c.date === day) : [];
              return (
                <div key={i} className={cx("cal-cell", !d && "cal-empty", day === today && "cal-today", overDay === day && "cal-over")}
                  onDragOver={(e) => { if (d && dragId) { e.preventDefault(); setOverDay(day); } }} onDragLeave={() => setOverDay(null)} onDrop={(e) => { e.preventDefault(); if (d) void dropOn(day); }}>
                  {d && <span className="cal-day">{d.getDate()}</span>}
                  {list.slice(0, 4).map((c) => card(c, false))}
                  {list.length > 4 && <button className="link tiny" onClick={() => { setAnchor(d!); chooseView("week"); }}>+{list.length - 4} — ver semana</button>}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="week">
          {days.map((d) => {
            const day = iso(d!);
            const list = inView.filter((c) => c.date === day);
            return (
              <section key={day} className={cx("week-col", day === today && "week-today", overDay === day && "cal-over")}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverDay(day); } }} onDragLeave={() => setOverDay(null)} onDrop={(e) => { e.preventDefault(); void dropOn(day); }}>
                <header className="week-head"><span>{WEEK[d!.getDay()]}</span><strong>{d!.getDate()}</strong></header>
                {list.length ? list.map((c) => card(c, true)) : <p className="tiny muted week-empty">—</p>}
              </section>
            );
          })}
        </div>
      )}
      {inView.length === 0 && <Empty title="Nenhum post neste período">{posts.length ? "Ajuste os filtros ou navegue para outro período." : "Crie um planejamento para os posts aparecerem aqui."}</Empty>}
    </div>
  );
}
