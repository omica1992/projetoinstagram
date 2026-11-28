import { computeAlerts, DEFAULT_ALERT_OPTIONS, sortAlerts, type ClientSnapshot, type ComputedAlert } from "@mibia/core/alerts";
import type { Client, Content, Plan } from "./model";

/** Alertas da operação (os mesmos do Painel), calculados a partir dos dados atuais. */
export function agencyAlerts(clients: Client[], contents: Content[], plans: Plan[], now = new Date()): ComputedAlert[] {
  const today = now.toISOString().slice(0, 10);
  const active = clients.filter((c) => c.status === "ACTIVE");
  const all = contents.filter((c) => c.status !== "ARCHIVED" && active.some((a) => a.id === c.clientId));
  const snapshots: ClientSnapshot[] = active.map((cl) => {
    const mine = all.filter((c) => c.clientId === cl.id);
    const published = mine.filter((c) => c.status === "DONE" && c.date && c.date <= today).map((c) => c.date!).sort();
    return {
      clientId: cl.id, clientName: cl.name, contractedPostsPerMonth: cl.contractedPostsPerMonth ?? null,
      lastPublishedAt: published.length ? new Date(published[published.length - 1] + "T12:00:00") : null,
      contents: mine.map((c) => ({ id: c.id, title: c.title, status: c.status, plannedDate: c.date ? new Date(c.date + "T12:00:00") : null, scheduled: c.status === "TO_SCHEDULE" || c.status === "DONE" })),
      plans: plans.filter((p) => p.clientId === cl.id).map((p) => ({ year: p.year, month: p.month, status: p.status, contentCount: 0 })),
    };
  });
  return sortAlerts(snapshots.flatMap((s) => computeAlerts(s, { now, ...DEFAULT_ALERT_OPTIONS })));
}

export interface Reminder { key: string; tone: "bad" | "warn" | "info"; title: string; detail?: string; href?: string }

/** Lembretes do dia: publicar hoje/amanhã, aprovações paradas e os alertas da operação. */
export function reminders(clients: Client[], contents: Content[], plans: Plan[], now = new Date()): Reminder[] {
  const day = (n: number) => { const d = new Date(now); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const today = day(0), tomorrow = day(1);
  const name = (id: string) => clients.find((c) => c.id === id)?.name ?? "";
  const live = contents.filter((c) => c.status !== "ARCHIVED");
  const out: Reminder[] = [];
  for (const c of live.filter((c) => c.date === today && ["APPROVED", "TO_SCHEDULE"].includes(c.status))) {
    out.push({ key: `today:${c.id}:${today}`, tone: "warn", title: `Publicar hoje: ${c.title}`, detail: name(c.clientId), href: `producao-${c.id}` });
  }
  for (const c of live.filter((c) => c.date === tomorrow && ["APPROVED", "TO_SCHEDULE"].includes(c.status))) {
    out.push({ key: `tomorrow:${c.id}:${tomorrow}`, tone: "info", title: `Publicar amanhã: ${c.title}`, detail: name(c.clientId), href: `producao-${c.id}` });
  }
  for (const c of live.filter((c) => c.date && c.date <= tomorrow && ["COPY", "DESIGN", "VALIDATION"].includes(c.status))) {
    out.push({ key: `notready:${c.id}:${c.date}`, tone: c.date! < today ? "bad" : "warn", title: `${c.date! < today ? "Atrasado" : "Ainda não está pronto"}: ${c.title}`, detail: `${name(c.clientId)} · data ${c.date!.slice(8)}/${c.date!.slice(5, 7)} · etapa ${c.status === "COPY" ? "Copy" : c.status === "DESIGN" ? "Design" : "Validação"}`, href: `producao-${c.id}` });
  }
  for (const a of agencyAlerts(clients, contents, plans, now)) {
    if (a.kind === "LATE_CONTENT") continue; // já coberto acima, com mais detalhe
    out.push({ key: `alert:${a.clientId}:${a.kind}:${today.slice(0, 7)}`, tone: a.severity === "CRITICAL" ? "bad" : a.severity === "WARNING" ? "warn" : "info", title: a.message, detail: name(a.clientId), href: `cliente-${a.clientId}` });
  }
  return out;
}
