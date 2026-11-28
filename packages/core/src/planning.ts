import { z } from "zod";
import { FORMATS, OBJECTIVES, type PlanConfig } from "./planning-base";

export * from "./planning-base";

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
    flexibleDates: z.boolean().optional(),
    weekdays: z.array(z.coerce.number().int().min(0).max(6)).min(1, "Escolha ao menos um dia da semana."),
    formatCounts: z.object(Object.fromEntries(FORMATS.map((f) => [f, z.number().int().min(0).optional()])) as Record<(typeof FORMATS)[number], z.ZodOptional<z.ZodNumber>>).optional(),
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

// O tipo gerado pelo schema precisa continuar compatível com o PlanConfig da base
const _compat: PlanConfig = {} as z.infer<typeof planConfigSchema>;
void _compat;

