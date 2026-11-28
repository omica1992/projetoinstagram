/**
 * Tarefas em segundo plano DENTRO da página: continuam rodando quando a pessoa fecha a tela/modal ou troca de
 * página no app, e avisam quando terminam. (Se a aba do navegador/claude.ai for fechada, a página para — não há
 * servidor rodando; a tarefa fica marcada como interrompida para ser refeita.)
 */
export interface Job {
  id: string; label: string; kind: string; target?: string; href?: string;
  status: "running" | "done" | "error"; step: string; message?: string; startedAt: number; endedAt?: number; seen?: boolean;
}

type Listener = (jobs: Job[]) => void;
let jobs: Job[] = [];
const listeners = new Set<Listener>();
const KEY = "mibia.jobs.running";

function emit() {
  for (const l of listeners) l(jobs);
  try { localStorage.setItem(KEY, JSON.stringify(jobs.filter((j) => j.status === "running").map((j) => ({ label: j.label, href: j.href, startedAt: j.startedAt })))); } catch { /* sem armazenamento */ }
  const running = jobs.filter((j) => j.status === "running").length;
  const unseen = jobs.filter((j) => j.status !== "running" && !j.seen).length;
  const base = document.title.replace(/^(\(\d+\) |⏳ |✓ )+/, "");
  document.title = running ? `⏳ ${base}` : unseen ? `(${unseen}) ${base}` : base;
}

export function subscribeJobs(l: Listener) { listeners.add(l); l(jobs); return () => { listeners.delete(l); }; }
export function getJobs() { return jobs; }
export function isRunning(target: string, kind?: string) { return jobs.some((j) => j.status === "running" && j.target === target && (!kind || j.kind === kind)); }
export function jobFor(target: string, kind?: string) { return [...jobs].reverse().find((j) => j.target === target && (!kind || j.kind === kind)); }
export function markSeen() { jobs = jobs.map((j) => (j.status === "running" ? j : { ...j, seen: true })); emit(); }
export function clearFinished() { jobs = jobs.filter((j) => j.status === "running"); emit(); }

/** Tarefas que estavam rodando quando a página foi fechada da última vez. */
export function interruptedLastTime(): { label: string; href?: string }[] {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return raw ? (JSON.parse(raw) as { label: string; href?: string }[]) : [];
  } catch { return []; }
}

let notify: ((j: Job) => void) | null = null;
export function onJobFinished(fn: (j: Job) => void) { notify = fn; }

/**
 * Roda `fn` como tarefa global. `fn` recebe `step(texto)` para mostrar o andamento.
 * Não depende de nenhuma tela: escreve no banco por conta própria.
 */
export function runJob(opts: { label: string; kind: string; target?: string; href?: string }, fn: (step: (s: string) => void) => Promise<string | void>): Promise<void> {
  if (opts.target && isRunning(opts.target, opts.kind)) return Promise.resolve();
  const job: Job = { id: Math.random().toString(36).slice(2), ...opts, status: "running", step: "Começando…", startedAt: Date.now() };
  jobs = [...jobs.slice(-19), job];
  emit();
  const update = (patch: Partial<Job>) => { jobs = jobs.map((j) => (j.id === job.id ? { ...j, ...patch } : j)); emit(); };
  return fn((s) => update({ step: s }))
    .then((msg) => { update({ status: "done", step: "", message: msg || "Pronto.", endedAt: Date.now() }); notify?.(jobs.find((j) => j.id === job.id)!); })
    .catch((e: unknown) => {
      const m = (e as { message?: string })?.message || "Não foi possível concluir.";
      update({ status: "error", step: "", message: m, endedAt: Date.now() });
      notify?.(jobs.find((j) => j.id === job.id)!);
    });
}
