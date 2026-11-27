import type { ContentStatus } from "@mibia/db";
import { isApprovedState } from "./workflow";

/**
 * Motor de alertas da seção 3.2. Função pura: recebe um retrato dos dados de cada cliente
 * e devolve alertas. Roda no Dashboard (sob demanda) e na rotina diária do worker.
 */
export interface ClientSnapshot {
  clientId: string;
  clientName: string;
  contractedPostsPerMonth: number | null;
  lastPublishedAt: Date | null;
  contents: {
    id: string;
    title: string;
    status: ContentStatus;
    plannedDate: Date | null;
    scheduled: boolean;
  }[];
  /** Planejamentos existentes (ano/mês/status). */
  plans: { year: number; month: number; status: string; contentCount: number }[];
}

export type AlertKind =
  | "NO_RECENT_POSTS"
  | "NO_PLAN_NEXT_WEEK"
  | "LATE_CONTENT"
  | "AWAITING_APPROVAL"
  | "APPROVED_NOT_SCHEDULED"
  | "BELOW_CONTRACTED_FREQUENCY"
  | "INCOMPLETE_MONTHLY_PLAN"
  | "NO_PLAN_NEXT_MONTH";

export interface ComputedAlert {
  clientId: string;
  kind: AlertKind;
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
  contentIds?: string[];
}

export interface AlertOptions {
  now: Date;
  /** Dias sem publicar que disparam alerta (configurável). */
  maxDaysWithoutPost: number;
  /** A partir de qual dia do mês cobrar o planejamento do mês seguinte. */
  nextMonthPlanDueDay: number;
}

export const DEFAULT_ALERT_OPTIONS: Omit<AlertOptions, "now"> = {
  maxDaysWithoutPost: 7,
  nextMonthPlanDueDay: 20,
};

const DAY = 86_400_000;
const ACTIVE_STATES: ContentStatus[] = ["COPY", "DESIGN", "VALIDATION", "APPROVED", "TO_SCHEDULE"];

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function computeAlerts(
  snapshot: ClientSnapshot,
  opts: AlertOptions,
): ComputedAlert[] {
  const alerts: ComputedAlert[] = [];
  const { now } = opts;
  const today = startOfDay(now);
  const { clientId, clientName: name } = snapshot;

  // 1. Cliente há muitos dias sem publicar
  if (snapshot.lastPublishedAt) {
    const days = Math.floor((today.getTime() - startOfDay(snapshot.lastPublishedAt).getTime()) / DAY);
    if (days >= opts.maxDaysWithoutPost) {
      alerts.push({
        clientId,
        kind: "NO_RECENT_POSTS",
        severity: days >= opts.maxDaysWithoutPost * 2 ? "CRITICAL" : "WARNING",
        message: `${name} está há ${days} dias sem publicar.`,
      });
    }
  }

  // 2. Conteúdos atrasados: data prevista passou e ainda não foi concluído
  const late = snapshot.contents.filter(
    (c) => c.plannedDate && startOfDay(c.plannedDate) < today && ACTIVE_STATES.includes(c.status),
  );
  if (late.length) {
    alerts.push({
      clientId,
      kind: "LATE_CONTENT",
      severity: "CRITICAL",
      message: `${name}: ${late.length} conteúdo(s) atrasado(s).`,
      contentIds: late.map((c) => c.id),
    });
  }

  // 3. Aguardando aprovação
  const awaiting = snapshot.contents.filter((c) => c.status === "VALIDATION");
  if (awaiting.length) {
    alerts.push({
      clientId,
      kind: "AWAITING_APPROVAL",
      severity: "INFO",
      message: `${name}: ${awaiting.length} conteúdo(s) aguardando aprovação.`,
      contentIds: awaiting.map((c) => c.id),
    });
  }

  // 4. Aprovados e não agendados
  const approvedNotScheduled = snapshot.contents.filter(
    (c) => isApprovedState(c.status) && c.status !== "DONE" && !c.scheduled,
  );
  if (approvedNotScheduled.length) {
    alerts.push({
      clientId,
      kind: "APPROVED_NOT_SCHEDULED",
      severity: "WARNING",
      message: `${name}: ${approvedNotScheduled.length} post(s) aprovado(s) ainda não agendado(s).`,
      contentIds: approvedNotScheduled.map((c) => c.id),
    });
  }

  // 5. Sem conteúdo previsto para os próximos 7 dias
  const nextWeekEnd = new Date(today.getTime() + 7 * DAY);
  const nextWeek = snapshot.contents.filter(
    (c) =>
      c.plannedDate &&
      c.plannedDate >= today &&
      c.plannedDate < nextWeekEnd &&
      c.status !== "ARCHIVED",
  );
  if (nextWeek.length === 0) {
    alerts.push({
      clientId,
      kind: "NO_PLAN_NEXT_WEEK",
      severity: "WARNING",
      message: `${name} não tem conteúdo planejado para os próximos 7 dias.`,
    });
  }

  // 6. Planejamento do mês atual abaixo da frequência contratada
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const currentPlan = snapshot.plans.find((p) => p.year === y && p.month === m);
  if (snapshot.contractedPostsPerMonth) {
    const monthContents = snapshot.contents.filter(
      (c) =>
        c.plannedDate &&
        c.plannedDate.getFullYear() === y &&
        c.plannedDate.getMonth() + 1 === m &&
        c.status !== "ARCHIVED",
    ).length;
    if (monthContents < snapshot.contractedPostsPerMonth) {
      alerts.push({
        clientId,
        kind: currentPlan ? "INCOMPLETE_MONTHLY_PLAN" : "BELOW_CONTRACTED_FREQUENCY",
        severity: "WARNING",
        message: `${name}: ${monthContents} de ${snapshot.contractedPostsPerMonth} publicações contratadas planejadas neste mês.`,
      });
    }
  }

  // 7. Planejamento do próximo mês ausente a partir do dia configurado
  if (now.getDate() >= opts.nextMonthPlanDueDay) {
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? y + 1 : y;
    const nextPlan = snapshot.plans.find((p) => p.year === ny && p.month === nm);
    if (!nextPlan || nextPlan.status === "DRAFT") {
      alerts.push({
        clientId,
        kind: "NO_PLAN_NEXT_MONTH",
        severity: "WARNING",
        message: `${name} ainda não tem planejamento aprovado para ${String(nm).padStart(2, "0")}/${ny}.`,
      });
    }
  }

  return alerts;
}

const SEVERITY_ORDER = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;

export function sortAlerts(alerts: ComputedAlert[]): ComputedAlert[] {
  return [...alerts].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
