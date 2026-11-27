import { z } from "zod";

export const FORMATS = ["FEED", "CAROUSEL", "REELS", "STORIES", "PHOTO"] as const;
export const FUNNEL_STAGES = ["TOP", "MIDDLE", "BOTTOM"] as const;
export const OBJECTIVES = ["ALCANCE", "AUTORIDADE", "ENGAJAMENTO", "CONVERSAO"] as const;
export const CONTENT_TYPES = ["EDUCATIVO", "INSTITUCIONAL", "COMERCIAL", "AUTORIDADE", "RELACIONAMENTO"] as const;

export const FORMAT_LABELS: Record<(typeof FORMATS)[number], string> = {
  FEED: "Feed", CAROUSEL: "Carrossel", REELS: "Reels", STORIES: "Stories", PHOTO: "Foto",
};
export const FUNNEL_LABELS: Record<(typeof FUNNEL_STAGES)[number], string> = { TOP: "Topo", MIDDLE: "Meio", BOTTOM: "Fundo" };
export const OBJECTIVE_LABELS: Record<(typeof OBJECTIVES)[number], string> = {
  ALCANCE: "Alcance", AUTORIDADE: "Autoridade", ENGAJAMENTO: "Engajamento", CONVERSAO: "Conversão",
};
export const CONTENT_TYPE_LABELS: Record<(typeof CONTENT_TYPES)[number], string> = {
  EDUCATIVO: "Educativo", INSTITUCIONAL: "Institucional", COMERCIAL: "Comercial", AUTORIDADE: "Autoridade", RELACIONAMENTO: "Relacionamento",
};
export const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const MONTH_LABELS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const optText = z.string().trim().max(4000).optional().transform((v) => (v ? v : undefined));

/** Configuração do planejamento — seção 5.2. */
export const planConfigSchema = z
  .object({
    frequency: z.coerce.number().int().min(1, "Mínimo 1 publicação.").max(60, "Máximo 60 publicações no mês."),
    formats: z.array(z.enum(FORMATS)).min(1, "Escolha ao menos um formato."),
    funnel: z.object({
      top: z.coerce.number().int().min(0).max(100),
      middle: z.coerce.number().int().min(0).max(100),
      bottom: z.coerce.number().int().min(0).max(100),
    }),
    objectives: z.array(z.enum(OBJECTIVES)).min(1, "Escolha ao menos um objetivo."),
    weekdays: z.array(z.coerce.number().int().min(0).max(6)).min(1, "Escolha ao menos um dia da semana."),
    audience: optText,
    themes: optText,
    campaigns: optText,
    toneOfVoice: optText,
    cta: optText,
    restrictions: optText,
    notes: optText,
  })
  .refine((c) => c.funnel.top + c.funnel.middle + c.funnel.bottom === 100, {
    message: "A distribuição do funil precisa somar 100%.",
    path: ["funnel"],
  });

export type PlanConfig = z.infer<typeof planConfigSchema>;

export const DEFAULT_PLAN_CONFIG: PlanConfig = planConfigSchema.parse({
  frequency: 12,
  formats: ["FEED", "CAROUSEL", "REELS"],
  funnel: { top: 50, middle: 30, bottom: 20 },
  objectives: ["ALCANCE", "ENGAJAMENTO"],
  weekdays: [1, 3, 5],
});

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Datas ISO (YYYY-MM-DD) do mês que caem nos dias da semana escolhidos. */
export function eligibleDates(year: number, month: number, weekdays: number[]): string[] {
  const out: string[] = [];
  for (let d = 1; d <= daysInMonth(year, month); d++) {
    const date = new Date(Date.UTC(year, month - 1, d));
    if (weekdays.includes(date.getUTCDay())) out.push(date.toISOString().slice(0, 10));
  }
  return out;
}

/** Distribui N publicações de forma uniforme pelos dias permitidos do mês. */
export function distributeDates(year: number, month: number, count: number, weekdays: number[]): string[] {
  let pool = eligibleDates(year, month, weekdays);
  if (pool.length === 0) pool = eligibleDates(year, month, [0, 1, 2, 3, 4, 5, 6]);
  if (count <= pool.length) {
    const step = pool.length / count;
    return Array.from({ length: count }, (_, i) => pool[Math.floor(i * step)]);
  }
  // Mais publicações que dias: repete dias em ordem
  return Array.from({ length: count }, (_, i) => pool[Math.floor((i * pool.length) / count)]);
}

/** Converte a distribuição percentual do funil em quantidades que somam N. */
export function funnelCounts(total: number, funnel: { top: number; middle: number; bottom: number }) {
  const top = Math.round((total * funnel.top) / 100);
  const middle = Math.round((total * funnel.middle) / 100);
  return { TOP: top, MIDDLE: middle, BOTTOM: Math.max(0, total - top - middle) };
}

export function isDateInMonth(iso: string, year: number, month: number) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso.startsWith(`${year}-${String(month).padStart(2, "0")}-`) &&
    Number(iso.slice(8)) >= 1 && Number(iso.slice(8)) <= daysInMonth(year, month);
}
