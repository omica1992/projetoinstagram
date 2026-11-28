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

import { distributeDates, eligibleDates, funnelCounts, isDateInMonth, planConfigSchema } from "./planning";

describe("planejamento", () => {
  it("distribui as publicações nos dias escolhidos do mês", () => {
    const dates = distributeDates(2026, 12, 12, [1, 3, 5]);
    expect(dates).toHaveLength(12);
    for (const d of dates) {
      expect(isDateInMonth(d, 2026, 12)).toBe(true);
      expect([1, 3, 5]).toContain(new Date(d + "T00:00:00Z").getUTCDay());
    }
    expect(new Set(dates).size).toBe(12);
    expect(eligibleDates(2026, 2, [0])).toHaveLength(4);
  });
  it("converte o funil em quantidades que somam o total", () => {
    expect(funnelCounts(12, { top: 50, middle: 30, bottom: 20 })).toEqual({ TOP: 6, MIDDLE: 4, BOTTOM: 2 });
    const c = funnelCounts(7, { top: 33, middle: 33, bottom: 34 });
    expect(c.TOP + c.MIDDLE + c.BOTTOM).toBe(7);
  });
  it("exige funil somando 100%", () => {
    const r = planConfigSchema.safeParse({ frequency: 8, formats: ["FEED"], funnel: { top: 50, middle: 30, bottom: 30 }, objectives: ["ALCANCE"], weekdays: [1] });
    expect(r.success).toBe(false);
  });
  it("valida datas do mês", () => {
    expect(isDateInMonth("2026-02-29", 2026, 2)).toBe(false);
    expect(isDateInMonth("2026-12-31", 2026, 12)).toBe(true);
    expect(isDateInMonth("2027-01-01", 2026, 12)).toBe(false);
  });
});

import { checkPlanConfig, DEFAULT_PLAN_CONFIG } from "./planning-base";

describe("validação leve do planejamento (app do Claude)", () => {
  it("aceita a configuração padrão e recusa as mesmas coisas que o schema", () => {
    expect(checkPlanConfig(DEFAULT_PLAN_CONFIG)).toBeNull();
    expect(planConfigSchema.safeParse(DEFAULT_PLAN_CONFIG).success).toBe(true);
    const bad = [
      { ...DEFAULT_PLAN_CONFIG, funnel: { top: 50, middle: 30, bottom: 30 } },
      { ...DEFAULT_PLAN_CONFIG, formats: [] },
      { ...DEFAULT_PLAN_CONFIG, weekdays: [] },
      { ...DEFAULT_PLAN_CONFIG, frequency: 0 },
      { ...DEFAULT_PLAN_CONFIG, frequency: 61 },
    ];
    for (const c of bad) {
      expect(checkPlanConfig(c)).not.toBeNull();
      expect(planConfigSchema.safeParse(c).success).toBe(false);
    }
  });
});

import { assignUniqueDates, checkDays, enforceFormatCounts } from "./planning-base";

describe("1 publicação por dia e quantidade por formato", () => {
  const cfg = { ...DEFAULT_PLAN_CONFIG, frequency: 6, formats: ["FEED", "CAROUSEL"] as ("FEED" | "CAROUSEL")[], weekdays: [1, 3, 5], flexibleDates: false };
  it("datas flexíveis: aceita o dia de uma data comemorativa fora dos dias escolhidos, ainda 1 por dia", () => {
    const items = [{ date: "2026-12-24", format: "FEED" as const }, { date: "2026-12-24", format: "CAROUSEL" as const }];
    const flex = assignUniqueDates(items, { ...cfg, flexibleDates: true }, 2026, 12, ["2026-12-24"]);
    expect(flex.map((i) => i.date)).toContain("2026-12-24");
    expect(new Set(flex.map((i) => i.date)).size).toBe(2);
    // Na geração, dia fora da base que não é data especial volta para a base
    const notSpecial = assignUniqueDates([{ date: "2026-12-06", format: "FEED" as const }], { ...cfg, flexibleDates: true }, 2026, 12, ["2026-12-24"]);
    expect(notSpecial[0].date).not.toBe("2026-12-06");
    const strict = assignUniqueDates(items, cfg, 2026, 12);
    expect(strict.map((i) => i.date)).not.toContain("2026-12-24");
  });
  it("desfaz dias repetidos e mantém os dias da semana escolhidos", () => {
    const items = [
      { date: "2026-12-02", format: "FEED" as const }, { date: "2026-12-02", format: "CAROUSEL" as const },
      { date: "2026-12-04", format: "FEED" as const }, { date: "2026-12-04", format: "CAROUSEL" as const },
      { date: "2027-01-10", format: "FEED" as const }, { date: "2026-12-07", format: "CAROUSEL" as const },
    ];
    const out = assignUniqueDates(items, cfg, 2026, 12);
    expect(new Set(out.map((i) => i.date)).size).toBe(6);
    for (const i of out) expect([1, 3, 5]).toContain(new Date(i.date + "T00:00:00Z").getUTCDay());
    expect(out.map((i) => i.date)).toContain("2026-12-02");
  });
  it("aponta quando a frequência passa dos dias disponíveis", () => {
    expect(checkDays({ ...cfg, frequency: 14 }, 2026, 12)).toMatch(/máximo 1 por dia/);
    expect(checkDays({ ...cfg, frequency: 13 }, 2026, 12)).toBeNull();
  });
  it("faz as quantidades por formato baterem", () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-0${i + 1}`, format: "FEED" as "FEED" | "CAROUSEL" }));
    const out = enforceFormatCounts(items, { ...cfg, formatCounts: { FEED: 2, CAROUSEL: 4 } });
    expect(out.filter((i) => i.format === "FEED")).toHaveLength(2);
    expect(out.filter((i) => i.format === "CAROUSEL")).toHaveLength(4);
  });
  it("valida a soma das quantidades", () => {
    expect(checkPlanConfig({ ...cfg, formatCounts: { FEED: 2, CAROUSEL: 3 } })).toMatch(/somam 5/);
    expect(checkPlanConfig({ ...cfg, formatCounts: { FEED: 7 } })).toMatch(/passam do total/);
    expect(checkPlanConfig({ ...cfg, formatCounts: { FEED: 2 } })).toBeNull();
    expect(planConfigSchema.safeParse({ ...cfg, formatCounts: { FEED: 2 } }).success).toBe(true);
  });
});
