import { describe, expect, it } from "vitest";
import {
  can,
  canAccessClient,
  computeAlerts,
  costUsd,
  profileCompleteness,
  statusAfterEdit,
  validateMove,
  WorkflowError,
  type ActorContext,
  type ClientSnapshot,
} from "./index";

describe("permissões", () => {
  it("cliente aprovador não edita conteúdo nem usa IA", () => {
    expect(can("CLIENT_APPROVER", "content.approve")).toBe(true);
    expect(can("CLIENT_APPROVER", "content.write")).toBe(false);
    expect(can("CLIENT_APPROVER", "ai.use")).toBe(false);
  });
  it("só admin gerencia usuários e configurações de IA", () => {
    expect(can("ADMIN", "user.manage")).toBe(true);
    expect(can("STRATEGIST", "user.manage")).toBe(false);
    expect(can("STRATEGIST", "ai.settings")).toBe(false);
  });
});

describe("isolamento por cliente", () => {
  const actor: ActorContext = { userId: "u", agencyId: "a1", role: "CLIENT_APPROVER", allowedClientIds: ["c1"] };
  it("bloqueia cliente de outra agência", () => {
    expect(canAccessClient({ ...actor, allowedClientIds: null }, { id: "c1", agencyId: "a2" })).toBe(false);
  });
  it("bloqueia cliente fora da lista permitida", () => {
    expect(canAccessClient(actor, { id: "c2", agencyId: "a1" })).toBe(false);
    expect(canAccessClient(actor, { id: "c1", agencyId: "a1" })).toBe(true);
  });
});

describe("fluxo do Kanban", () => {
  it("conteúdo aprovado editado volta para validação (regra 3)", () => {
    expect(statusAfterEdit("APPROVED")).toBe("VALIDATION");
    expect(statusAfterEdit("TO_SCHEDULE")).toBe("VALIDATION");
    expect(statusAfterEdit("COPY")).toBe("COPY");
  });
  it("não programa conteúdo sem aprovação", () => {
    expect(() => validateMove({ from: "VALIDATION", to: "TO_SCHEDULE", canApprove: true })).toThrow(WorkflowError);
  });
  it("aprovar exige permissão", () => {
    expect(() => validateMove({ from: "VALIDATION", to: "APPROVED", canApprove: false })).toThrow(WorkflowError);
    expect(() => validateMove({ from: "VALIDATION", to: "APPROVED", canApprove: true })).not.toThrow();
  });
});

describe("custos", () => {
  it("calcula custo com cache e desconto de batch", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000 };
    expect(costUsd("claude-sonnet-5-5", usage)).toBeCloseTo(2 + 1 + 0.1);
    expect(costUsd("claude-sonnet-5-5", usage, true)).toBeCloseTo(1.55);
    expect(costUsd("modelo-desconhecido", usage)).toBe(0);
  });
});

describe("completude do perfil", () => {
  it("conta campos preenchidos", () => {
    expect(profileCompleteness(null)).toBe(0);
    expect(profileCompleteness({ businessDescription: "x", forbiddenWords: ["a"] })).toBe(20);
  });
});

describe("alertas", () => {
  const now = new Date(2026, 10, 27, 10); // 27/11/2026
  const base: ClientSnapshot = {
    clientId: "c1",
    clientName: "Padaria Sol",
    contractedPostsPerMonth: 12,
    lastPublishedAt: new Date(2026, 10, 10),
    contents: [
      { id: "1", title: "Atrasado", status: "DESIGN", plannedDate: new Date(2026, 10, 20), scheduled: false },
      { id: "2", title: "Aprovado", status: "APPROVED", plannedDate: new Date(2026, 10, 29), scheduled: false },
      { id: "3", title: "Validar", status: "VALIDATION", plannedDate: new Date(2026, 10, 30), scheduled: false },
    ],
    plans: [{ year: 2026, month: 11, status: "APPROVED", contentCount: 3 }],
  };
  const alerts = computeAlerts(base, { now, maxDaysWithoutPost: 7, nextMonthPlanDueDay: 20 });
  const kinds = alerts.map((a) => a.kind);

  it("identifica os alertas reais a partir dos dados", () => {
    expect(kinds).toContain("NO_RECENT_POSTS");
    expect(kinds).toContain("LATE_CONTENT");
    expect(kinds).toContain("AWAITING_APPROVAL");
    expect(kinds).toContain("APPROVED_NOT_SCHEDULED");
    expect(kinds).toContain("INCOMPLETE_MONTHLY_PLAN");
    expect(kinds).toContain("NO_PLAN_NEXT_MONTH");
    expect(kinds).not.toContain("NO_PLAN_NEXT_WEEK");
  });
  it("não gera alertas falsos para cliente em dia", () => {
    const ok = computeAlerts(
      { ...base, lastPublishedAt: new Date(2026, 10, 26), contractedPostsPerMonth: 1,
        contents: [{ id: "x", title: "ok", status: "COPY", plannedDate: new Date(2026, 10, 28), scheduled: false }],
        plans: [...base.plans, { year: 2026, month: 12, status: "APPROVED", contentCount: 10 }] },
      { now, maxDaysWithoutPost: 7, nextMonthPlanDueDay: 20 },
    );
    expect(ok).toEqual([]);
  });
});
