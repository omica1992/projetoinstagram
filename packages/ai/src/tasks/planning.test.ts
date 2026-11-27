import { describe, expect, it } from "vitest";
import { planConfigSchema } from "@mibia/core/planning";
import { mockItems, normalizeItems, planItemsSchema, type PlanItem } from "./planning";

const config = planConfigSchema.parse({
  frequency: 8, formats: ["CAROUSEL", "REELS"], funnel: { top: 50, middle: 25, bottom: 25 }, objectives: ["ALCANCE"], weekdays: [2, 4],
});

describe("planejamento — regras que não dependem do modelo", () => {
  it("modo simulado gera a quantidade, formatos e dias configurados", () => {
    const items = mockItems("Padaria", config, 2026, 12);
    expect(planItemsSchema.safeParse({ items }).success).toBe(true);
    expect(items).toHaveLength(8);
    expect(new Set(items.map((i) => i.format))).toEqual(new Set(["CAROUSEL", "REELS"]));
    for (const i of items) expect([2, 4]).toContain(new Date(i.date + "T00:00:00Z").getUTCDay());
    const funnel = items.reduce<Record<string, number>>((a, i) => ({ ...a, [i.funnelStage]: (a[i.funnelStage] ?? 0) + 1 }), {});
    expect(funnel).toEqual({ TOP: 4, MIDDLE: 2, BOTTOM: 2 });
  });

  it("corrige o que o modelo errar: excesso, formato não permitido e data fora do mês", () => {
    const base = mockItems("Padaria", config, 2026, 12)[0];
    const bad: PlanItem[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ ...base, title: `p${i}` })),
    ];
    bad[0] = { ...bad[0], format: "STORIES", date: "2027-01-05" };
    const fixed = normalizeItems(bad, config, 2026, 12);
    expect(fixed).toHaveLength(8);
    expect(fixed.every((i) => i.format === "CAROUSEL" || i.format === "REELS")).toBe(true);
    expect(fixed.every((i) => i.date.startsWith("2026-12-"))).toBe(true);
    expect([...fixed].map((i) => i.date)).toEqual([...fixed].map((i) => i.date).sort());
  });
});
