import { z } from "zod";

const optionalText = z
  .string()
  .trim()
  .max(10_000)
  .optional()
  .transform((v) => (v ? v : undefined));

/** Lista digitada como texto (uma por linha ou separada por vírgula). */
export const wordList = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(/[\n,;]/)
      .map((s) => s.trim())
      .filter(Boolean),
  );

export const clientCreateSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da empresa.").max(200),
  segment: optionalText,
  contractedPostsPerMonth: z.coerce.number().int().min(0).max(500).optional(),
});

export const clientProfileSchema = z.object({
  businessDescription: optionalText,
  productsServices: optionalText,
  differentiators: optionalText,
  region: optionalText,
  website: optionalText,
  marketingGoals: optionalText,
  positioning: optionalText,
  targetAudience: optionalText,
  toneOfVoice: optionalText,
  language: optionalText,
  recommendedWords: wordList,
  forbiddenWords: wordList,
  communicationRestrictions: optionalText,
  objections: optionalText,
  currentOffers: optionalText,
  mainCompetitors: optionalText,
});

export type ClientProfileInput = z.infer<typeof clientProfileSchema>;

export const hexColor = z
  .string()
  .trim()
  .regex(/^#([0-9a-fA-F]{6})$/, "Use o formato #RRGGBB.");

export const brandColorSchema = z.object({
  name: z.string().trim().min(1).max(60),
  hex: hexColor,
  role: z.enum(["primary", "secondary", "accent", "neutral"]),
});

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("E-mail inválido."),
  password: z.string().min(6, "Senha muito curta."),
});

/** Campos usados para medir a completude da base de conhecimento. */
export const PROFILE_COMPLETENESS_FIELDS = [
  "businessDescription",
  "productsServices",
  "differentiators",
  "region",
  "marketingGoals",
  "positioning",
  "targetAudience",
  "toneOfVoice",
  "forbiddenWords",
  "objections",
] as const;

export function profileCompleteness(profile: Record<string, unknown> | null | undefined): number {
  if (!profile) return 0;
  const filled = PROFILE_COMPLETENESS_FIELDS.filter((f) => {
    const v = profile[f];
    return Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim().length > 0;
  }).length;
  return Math.round((filled / PROFILE_COMPLETENESS_FIELDS.length) * 100);
}
