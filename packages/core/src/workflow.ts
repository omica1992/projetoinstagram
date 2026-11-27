import type { ContentStatus } from "@mibia/db";

/** Colunas do Kanban na ordem da seção 6.1. */
export const KANBAN_COLUMNS: { status: ContentStatus; label: string }[] = [
  { status: "COPY", label: "Copy" },
  { status: "DESIGN", label: "Design" },
  { status: "VALIDATION", label: "Validação" },
  { status: "APPROVED", label: "Aprovado" },
  { status: "TO_SCHEDULE", label: "Programar" },
  { status: "DONE", label: "Concluído" },
];

export const STATUS_LABELS: Record<ContentStatus, string> = {
  IDEA: "Ideia (planejamento)",
  COPY: "Copy",
  DESIGN: "Design",
  VALIDATION: "Validação",
  APPROVED: "Aprovado",
  TO_SCHEDULE: "Programar",
  DONE: "Concluído",
  ARCHIVED: "Arquivado",
};

const APPROVED_STATES: ContentStatus[] = ["APPROVED", "TO_SCHEDULE", "DONE"];

export function isApprovedState(status: ContentStatus): boolean {
  return APPROVED_STATES.includes(status);
}

/**
 * Regra 3: nenhum conteúdo aprovado pode ser alterado sem voltar para validação.
 * Retorna o status que o conteúdo deve assumir após uma edição de copy/design.
 */
export function statusAfterEdit(current: ContentStatus): ContentStatus {
  return isApprovedState(current) ? "VALIDATION" : current;
}

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}

/**
 * Valida movimentação manual no Kanban (arrastar e soltar).
 * - Para entrar em APPROVED/TO_SCHEDULE/DONE é preciso ter permissão de aprovação.
 * - Para ir a DONE é preciso ter passado por aprovação (publicações exigem aprovação humana — regra 7).
 */
export function validateMove(params: {
  from: ContentStatus;
  to: ContentStatus;
  canApprove: boolean;
}): void {
  const { from, to, canApprove } = params;
  if (from === to) return;
  if (to === "IDEA") throw new WorkflowError("Cards do Kanban não voltam para o planejamento.");
  if (isApprovedState(to) && !isApprovedState(from) && !canApprove) {
    throw new WorkflowError("Somente quem pode aprovar move um card para Aprovado.");
  }
  if ((to === "TO_SCHEDULE" || to === "DONE") && !isApprovedState(from)) {
    throw new WorkflowError("O conteúdo precisa ser aprovado antes de ser programado.");
  }
}
