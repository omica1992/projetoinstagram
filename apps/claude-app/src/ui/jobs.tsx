import { clearFinished, interruptedLastTime, markSeen, onJobFinished, subscribeJobs, type Job } from "../lib/jobs";
import { Button, cx, toast } from "./kit";

const { useState, useEffect, useRef } = React;

export function useJobs(): Job[] {
  const [list, setList] = useState<Job[]>([]);
  useEffect(() => subscribeJobs((j) => setList([...j])), []);
  return list;
}

function ago(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  return s < 60 ? `${s}s` : `${Math.round(s / 60)} min`;
}

/** "Tarefas" no topo: o que está rodando em segundo plano e o que já terminou. */
export function JobsMenu({ go }: { go: (hash: string) => void }) {
  const jobs = useJobs();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onJobFinished((j) => {
      const text = `${j.label}: ${j.message ?? ""}`;
      if (j.status === "done") toast.ok(`✓ Pronto — ${text}`); else toast.err(`Falhou — ${text}`);
      try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("Mibia Marketing", { body: text }); } catch { /* sem notificação do sistema */ }
    });
    const lost = interruptedLastTime();
    if (lost.length) toast.err(`A página foi fechada com ${lost.length} tarefa(s) em andamento (${lost.map((l) => l.label).join("; ")}). Elas não terminaram — peça de novo.`);
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const running = jobs.filter((j) => j.status === "running");
  const unseen = jobs.filter((j) => j.status !== "running" && !j.seen).length;
  if (!jobs.length) return null;
  return (
    <div className="jobs" ref={box}>
      <button className={cx("jobs-btn", running.length > 0 && "jobs-on")} aria-expanded={open} onClick={() => { setOpen(!open); if (!open) markSeen(); }}>
        {running.length ? <><span className="spinner" aria-hidden /> {running.length} em andamento</> : <>Tarefas{unseen ? <span className="jobs-dot">{unseen}</span> : null}</>}
      </button>
      {open && (
        <div className="jobs-panel" role="dialog" aria-label="Tarefas">
          <p className="tiny muted">Rodam enquanto esta página estiver aberta no claude.ai — pode fechar telas e trocar de página.</p>
          <ul className="plain-list">
            {[...jobs].reverse().map((j) => (
              <li key={j.id} className="job">
                <div className="row between"><strong className="small">{j.status === "running" ? "⏳" : j.status === "done" ? "✓" : "✗"} {j.label}</strong><span className="tiny muted">{ago(j.endedAt ?? j.startedAt)}</span></div>
                <p className={cx("tiny", j.status === "error" ? "text-bad" : "muted")}>{j.status === "running" ? j.step : j.message}</p>
                {j.href && j.status !== "running" && <button className="link tiny" onClick={() => { setOpen(false); go(j.href!); }}>Abrir</button>}
              </li>
            ))}
          </ul>
          {jobs.some((j) => j.status !== "running") && <Button small variant="ghost" onClick={clearFinished}>Limpar concluídas</Button>}
        </div>
      )}
    </div>
  );
}
