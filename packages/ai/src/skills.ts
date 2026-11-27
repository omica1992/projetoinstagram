import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";

/**
 * Definição de Skill (seção 12.3). Os arquivos em packages/ai/skills/*.md são a versão inicial;
 * no banco, cada edição pela interface vira uma nova SkillVersion.
 */
export const skillFrontmatterSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(2),
  group: z.enum(["STRATEGY", "CREATION", "VISUAL", "QUALITY"]),
  modelTier: z.enum(["ADVANCED", "STANDARD", "FAST"]),
  description: z.string().min(10),
  expertise: z.string().min(10),
  requiredContext: z.array(z.string()).min(1),
  qualityCriteria: z.array(z.string()).min(1),
  constraints: z.array(z.string()).min(1),
  allowedTools: z.array(z.string()),
  validationRules: z.array(z.string()).min(1),
  outputFormat: z.string().min(5),
});

export interface SkillDefinition extends z.infer<typeof skillFrontmatterSchema> {
  /** 4. Metodologia (Markdown) */
  methodology: string;
  /** 9. Exemplos de entrada e saída (Markdown) */
  examples: string;
}

/** Blocos de contexto que uma Skill pode pedir (seção 11.1). */
export const CONTEXT_BLOCKS = [
  "profile",
  "brand",
  "preferences",
  "history",
  "plans",
  "references",
  "assets",
  "competitors",
  "trends",
  "metrics",
  "documents",
] as const;
export type ContextBlock = (typeof CONTEXT_BLOCKS)[number];

export function parseSkillMarkdown(source: string, fileName = "skill"): SkillDefinition {
  const { data, content } = matter(source);
  const parsed = skillFrontmatterSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`Skill inválida em ${fileName}: ${parsed.error.message}`);
  }
  const unknown = parsed.data.requiredContext.filter(
    (b) => !(CONTEXT_BLOCKS as readonly string[]).includes(b),
  );
  if (unknown.length) throw new Error(`Skill ${fileName}: blocos de contexto desconhecidos: ${unknown.join(", ")}`);

  const [methodologyPart, examplesPart = ""] = content.split(/^## Exemplos\s*$/m);
  const methodology = methodologyPart.replace(/^## Metodologia\s*$/m, "").trim();
  if (!methodology) throw new Error(`Skill ${fileName}: seção "## Metodologia" vazia.`);
  return { ...parsed.data, methodology, examples: examplesPart.trim() };
}

export function loadSkillFiles(dir: string): SkillDefinition[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => parseSkillMarkdown(fs.readFileSync(path.join(dir, f), "utf8"), f));
}

/** Instruções da Skill como entram no prompt (parte estável, cacheável). */
export interface SkillPromptSource {
  name: string;
  description: string;
  expertise: string;
  methodology: string;
  qualityCriteria: string[];
  constraints: string[];
  outputFormat: string;
  examples: string;
}

export function renderSkillInstructions(skill: SkillPromptSource): string {
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  return [
    `<skill name="${skill.name}">`,
    `Finalidade: ${skill.description}`,
    `Especialidade: ${skill.expertise}`,
    `## Metodologia\n${skill.methodology}`,
    `## Critérios de qualidade\n${list(skill.qualityCriteria)}`,
    `## Restrições\n${list(skill.constraints)}`,
    `## Formato de saída\n${skill.outputFormat}`,
    skill.examples ? `## Exemplos\n${skill.examples}` : "",
    `</skill>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
