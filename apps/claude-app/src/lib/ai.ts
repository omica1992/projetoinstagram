import { generateHtmlDesign } from "./ai-html";
import { agencyLessonsText, type AgencyLesson } from "./audit";
import { artTextSpec, artTextsFor, checkCopy, copyCheckSummary, issuesText, type CopyCheck } from "./design-copy";
import { assignUniqueDates, definedCounts, eligibleDates, enforceFormatCounts, FORMAT_LABELS, FORMATS, isDateInMonth, MONTH_LABELS, type PlanConfig } from "@mibia/core/planning-base";
import type { SampleFn } from "./platform";
import { designToPng, fontCatalogText, loadImage, sanitizeDesign, SIZES, visibleBox, type Design, type FontCatalog } from "./design";
import { ICONS } from "./icons";
import { checkDesign, toneLabel, tonesFor } from "./design-quality";
import type { Client, ClientFile, Content, ContentBody, Copy, Format, Funnel, PlanEvent, Preference, Reference, Skill, SkillVersion, Strategy } from "./model";

/**
 * Toda a IA roda no Claude de quem está usando a página (capacidade `sample`).
 * Cada chamada é independente: instruções, Skills, contexto do cliente e formato de saída vão no próprio pedido.
 * "Subagentes" = chamadas separadas, cada uma com suas Skills; as independentes rodam em paralelo.
 */

export type Tier = "quick" | "default" | "complex";
const TIER_BY_SKILL: Record<SkillVersion["modelTier"], Tier> = { ADVANCED: "complex", STANDARD: "default", FAST: "quick" };

export const GENERAL_RULES = `Você é o agente de marketing da Mibia Digital, uma agência que cuida do marketing de vários clientes.
Regras permanentes:
- Escreva em português do Brasil.
- Use SOMENTE as informações do cliente abaixo. Nunca invente dados, preços, números, depoimentos ou ofertas.
- Respeite rigorosamente as palavras e abordagens proibidas e as preferências aprendidas do cliente.
- Evite repetir temas e ganchos do histórico recente.
- Siga a metodologia, os critérios de qualidade, as restrições e o formato das Skills carregadas.`;

export function activeVersion(skill: Skill): SkillVersion | undefined {
  return skill.versions.find((v) => v.version === skill.activeVersion);
}

export function renderSkill(skill: Skill, v: SkillVersion | undefined = activeVersion(skill)): string {
  if (!v) return "";
  const list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
  return [
    `<skill name="${skill.name}">`,
    `Finalidade: ${v.description}`,
    `Especialidade: ${v.expertise}`,
    `## Metodologia\n${v.methodology}`,
    `## Critérios de qualidade\n${list(v.qualityCriteria)}`,
    `## Restrições\n${list(v.constraints)}`,
    `## Formato de saída\n${v.outputFormat}`,
    v.examples ? `## Exemplos\n${v.examples}` : "",
    `</skill>`,
  ].filter(Boolean).join("\n\n");
}

export interface ClientKnowledge {
  client: Client;
  preferences: Preference[];
  history: Content[];
  references: Reference[];
  files: ClientFile[];
  /** Lições gerais da agência (auditorias anteriores) */
  agencyLessons?: AgencyLesson[];
}

/** Regras do texto — as MESMAS para quem escreve e para quem audita (nota baixa = regra descumprida). */
export const COPY_RULES = `## Regras do texto (o auditor cobra exatamente estas)
1. Fatos: use só o que está na base do cliente, documentos e briefing. NUNCA invente nomes (submarcas, produtos, pessoas), números, preços, prazos, prêmios ou depoimentos.
2. Originalidade: não repita tema, gancho ou título dos conteúdos do histórico recente; traga um ângulo novo.
3. Coerência: título da pauta, gancho, capa/título da arte e CTA contam a mesma história.
4. Legenda complementar: aprofunda ou conta a história por trás da peça; não repete o texto da arte/slides/vídeo.
5. Marca: tom de voz do cliente, palavras recomendadas, nenhuma palavra ou abordagem proibida, restrições respeitadas.
6. Concretude: nada de afirmações genéricas ou clichês sem base ("cada vez mais", "no cenário atual"); prefira exemplos e benefícios concretos do cliente.
7. Formato: estrutura completa do formato (todos os slides/cenas/stories), texto da arte curto e legível, CTA claro e possível de cumprir.
8. Português correto, sem erros de digitação, concordância ou pontuação.`;

/** Contexto do cliente (seção 11.1) — só deste cliente, nunca de outro. */
export function clientContext(k: ClientKnowledge, opts: { history?: boolean; references?: boolean; files?: boolean } = {}): string {
  const { client } = k;
  const p = client.profile ?? {};
  const b = client.brand ?? {};
  const line = (label: string, v?: string | string[]) => {
    const s = Array.isArray(v) ? v.join(", ") : v;
    return s && s.trim() ? `**${label}:** ${s.trim()}` : "";
  };
  const parts = [
    `# Cliente: ${client.name}`,
    line("Segmento", client.segment),
    "## Base de conhecimento",
    line("Descrição do negócio", p.businessDescription), line("Produtos e serviços", p.productsServices), line("Diferenciais", p.differentiators),
    line("Região", p.region), line("Site e redes", p.website), line("Objetivos de marketing", p.marketingGoals), line("Posicionamento", p.positioning),
    line("Público-alvo", p.targetAudience), line("Personas", p.personas), line("Tom de voz", p.toneOfVoice), line("Linguagem", p.language),
    line("Palavras recomendadas", p.recommendedWords), line("Palavras e abordagens PROIBIDAS", p.forbiddenWords),
    line("Restrições de comunicação", p.communicationRestrictions), line("Objeções frequentes", p.objections),
    line("Ofertas e campanhas vigentes", p.currentOffers), line("Concorrentes", p.mainCompetitors),
    "## Identidade visual",
    b.colors?.length ? `Cores: ${b.colors.map((c) => `${c.name} ${c.hex} (${c.role})`).join(", ")}` : "",
    line("Fontes", [b.primaryFont, b.secondaryFont].filter(Boolean) as string[]), line("Uso da tipografia", b.typographyNotes),
    line("Estilo gráfico", b.graphicStyle), line("Texturas e grafismos", b.textures), line("Uso do logo", b.logoUsage),
    line("Estilo fotográfico", b.photographicStyle), line("Diretrizes visuais", b.visualGuidelines),
  ];
  const prefs = k.preferences.filter((x) => x.active).sort((a, z) => z.weight - a.weight).slice(0, 40);
  if (prefs.length) parts.push("## Preferências e lições aprendidas deste cliente (siga sempre)", ...prefs.map((x) => `- [${x.category}] ${x.statement}`));
  const lessons = agencyLessonsText(k.agencyLessons);
  if (lessons) parts.push(lessons);
  const docs = k.files.filter((f) => f.kind === "DOCUMENT" && (f.summary || f.keyFacts?.length));
  if (docs.length) parts.push("## Documentos institucionais", ...docs.map((d) => `### ${d.title}\n${d.summary ?? ""}${d.keyFacts?.length ? "\nFatos-chave:\n" + d.keyFacts.map((f) => `- ${f}`).join("\n") : ""}`));
  if (opts.history !== false && k.history.length) {
    const recent = [...k.history].filter((c) => c.status !== "ARCHIVED" && c.date).sort((a, z) => (z.date ?? "").localeCompare(a.date ?? "")).slice(0, 90);
    parts.push("## Histórico de conteúdos (evite repetir temas e ganchos)", ...recent.map((c) => `- ${c.date} · ${c.format} · ${c.funnelStage ?? "-"} · ${c.title}${c.body?.hook ? ` — gancho: ${c.body.hook}` : ""}`));
  }
  if (opts.references !== false && k.references.length) {
    parts.push("## Referências", ...k.references.slice(0, 20).map((r) => `- [${r.type}] ${r.title}${r.theme ? ` · tema: ${r.theme}` : ""}${r.style ? ` · estilo: ${r.style}` : ""}${r.notes ? ` · ${r.notes}` : ""}${r.content ? ` · texto: ${r.content.slice(0, 300)}` : ""}`));
  }
  if (opts.files) {
    const imgs = k.files.filter((f) => f.kind === "IMAGE" && (f.aiTags?.length || f.tags?.length)).slice(0, 40);
    if (imgs.length) parts.push("## Banco de imagens (cite pelo id)", ...imgs.map((f) => `- ${f.id}: ${f.title} · ${[...(f.tags ?? []), ...(f.aiTags ?? [])].join(", ")}${f.aiDescription ? ` · ${f.aiDescription}` : ""}`));
  }
  return parts.filter(Boolean).join("\n").slice(0, 120_000);
}

export function skillsText(skills: Skill[], slugs: string[]) {
  return slugs.map((s) => skills.find((x) => x.slug === s && x.active)).filter(Boolean).map((s) => renderSkill(s!)).filter(Boolean).join("\n\n");
}
export function tierFor(skills: Skill[], slugs: string[], fallback: Tier = "default"): Tier {
  const v = skills.find((x) => x.slug === slugs[0] && x.active);
  const av = v && activeVersion(v);
  return av ? TIER_BY_SKILL[av.modelTier] : fallback;
}

async function askJson<T>(sample: SampleFn, prompt: string, tier: Tier, signal?: AbortSignal): Promise<T> {
  return (await sample.json(prompt, { modelTier: tier, signal })) as T;
}

function formatPlanText(config: PlanConfig) {
  const counts = definedCounts(config);
  const fixed = config.formats.filter((f) => counts[f] !== undefined).map((f) => `${FORMAT_LABELS[f]} (${f}): exatamente ${counts[f]}`);
  const free = config.formats.filter((f) => counts[f] === undefined).map((f) => `${FORMAT_LABELS[f]} (${f})`);
  if (!fixed.length) return `Quantidade por formato: você decide a proporção mais adequada aos objetivos, usando todos os formatos permitidos.`;
  return `Quantidade por formato: ${fixed.join("; ")}${free.length ? `; o restante distribua entre ${free.join(", ")}` : ""}.`;
}

export function configText(config: PlanConfig, year: number, month: number) {
  return [
    `Período: ${MONTH_LABELS[month - 1]} de ${year}`,
    `Quantidade de publicações: ${config.frequency}`,
    `Formatos permitidos: ${config.formats.join(", ")}`,
    formatPlanText(config),
    `Funil: topo ${config.funnel.top}%, meio ${config.funnel.middle}%, fundo ${config.funnel.bottom}%`,
    `Objetivos: ${config.objectives.join(", ")}`,
    `Dias da semana para publicar (0=domingo): ${config.weekdays.join(", ")}` +
      (config.flexibleDates ? " — são a BASE: você pode mover uma pauta para outro dia do mês quando houver data sazonal, comemorativa ou específica relevante para o cliente (diga isso na justificativa)." : " — use somente esses dias."),
    config.audience && `Público foco: ${config.audience}`,
    config.themes && `Temas obrigatórios: ${config.themes}`,
    config.campaigns && `Campanhas e ofertas: ${config.campaigns}`,
    config.toneOfVoice && `Ajuste de tom neste mês: ${config.toneOfVoice}`,
    config.cta && `CTA esperado: ${config.cta}`,
    config.restrictions && `Restrições deste mês: ${config.restrictions}`,
    config.notes && `Orientações: ${config.notes}`,
  ].filter(Boolean).join("\n");
}

// ─────────────────────────── Planejamento (seção 5.3 + 13) ───────────────────────────

export interface PlanItem {
  title: string; theme: string; date: string; format: Format; objective: string; funnelStage: Funnel; contentType: string;
  audience: string; hook: string; approach: string; centralMessage: string; cta: string; rationale: string; outline: string[]; caption: string;
}

const ITEM_SHAPE = `{"title": string, "theme": string, "date": "AAAA-MM-DD", "format": "FEED"|"CAROUSEL"|"REELS"|"STORIES"|"PHOTO", "objective": "ALCANCE"|"AUTORIDADE"|"ENGAJAMENTO"|"CONVERSAO", "funnelStage": "TOP"|"MIDDLE"|"BOTTOM", "contentType": "EDUCATIVO"|"INSTITUCIONAL"|"COMERCIAL"|"AUTORIDADE"|"RELACIONAMENTO", "audience": string, "hook": string, "approach": string, "centralMessage": string, "cta": string, "rationale": string, "outline": string[], "caption": string (Legenda complementar: aprofunda, contextualiza ou conta a história por trás da peça e conduz ao CTA; NUNCA repete o texto que já está na arte, nos slides ou falado no vídeo; em stories, deixe vazio)}`;

/** Regras garantidas por código: quantidade, formatos permitidos e datas no mês. */
export function normalizeItems(items: PlanItem[], config: PlanConfig, year: number, month: number, specialDates?: string[]): PlanItem[] {
  const allowed = new Set<string>(config.formats);
  const base = items
    .filter((it) => it && typeof it.title === "string")
    .slice(0, config.frequency)
    .map((it, i) => ({
      ...it,
      format: (allowed.has(it.format) ? it.format : config.formats[i % config.formats.length]) as Format,
      funnelStage: (["TOP", "MIDDLE", "BOTTOM"].includes(it.funnelStage) ? it.funnelStage : "TOP") as Funnel,
      date: String(it.date ?? ""),
      outline: Array.isArray(it.outline) ? it.outline.map(String) : [],
      caption: typeof it.caption === "string" ? it.caption : "",
    }));
  // Regras garantidas pelo sistema: quantidade por formato e no máximo 1 publicação por dia
  return assignUniqueDates(enforceFormatCounts(base, config), config, year, month, specialDates);
}

/** Para edições pontuais: se a data já tem outra pauta, devolve o dia livre mais próximo (ou null se não houver). */
export function freeDateNear(date: string, taken: string[], config: PlanConfig, year: number, month: number): string | null {
  const pool = eligibleDates(year, month, config.weekdays).filter((d) => !taken.includes(d));
  // Datas flexíveis: aceita qualquer dia livre do mês pedido pelo Claude (data comemorativa)
  if (config.flexibleDates && isDateInMonth(date, year, month) && !taken.includes(date)) return date;
  if (!pool.length) return null;
  if (isDateInMonth(date, year, month) && !taken.includes(date) && pool.includes(date)) return date;
  const t = Date.parse((isDateInMonth(date, year, month) ? date : pool[0]) + "T00:00:00Z");
  return pool.reduce((a, b) => (Math.abs(Date.parse(b + "T00:00:00Z") - t) < Math.abs(Date.parse(a + "T00:00:00Z") - t) ? b : a));
}

export interface PlanProgress { step: string; done: string[] }

export async function generatePlanWithClaude(params: {
  sample: SampleFn; skills: Skill[]; knowledge: ClientKnowledge; config: PlanConfig; year: number; month: number;
  onProgress: (p: PlanProgress) => void; signal?: AbortSignal;
}): Promise<{ items: PlanItem[]; strategy: Strategy; events: PlanEvent[] }> {
  const { sample, skills, knowledge, config, year, month, onProgress, signal } = params;
  const ctx = clientContext(knowledge);
  const cfg = configText(config, year, month);
  const done: string[] = [];
  const progress = (step: string) => onProgress({ step, done: [...done] });

  progress("Agentes de estratégia e de datas trabalhando em paralelo…");
  const strategySlugs = ["marketing-strategist", "funnel-strategist"];
  const [strategy, dates] = await Promise.all([
    askJson<Strategy>(sample,
      `${GENERAL_RULES}\n\n${skillsText(skills, strategySlugs)}\n\n${ctx}\n\n## Tarefa\nVocê é o agente de ESTRATÉGIA. Defina o direcionamento do mês.\n${cfg}\n\n` +
      `Responda só com JSON: {"objectives":[{"goal":string,"metric":string}],"positioningFocus":string,"keyMessages":string[],"pillars":[{"name":string,"description":string}]}`,
      tierFor(skills, strategySlugs, "complex"), signal).then((r) => { done.push("Estratégia definida"); progress("Aguardando os demais agentes…"); return r; }),
    askJson<{ events: PlanEvent[] }>(sample,
      `${GENERAL_RULES}\n\n${skillsText(skills, ["trend-researcher"])}\n\n# Cliente: ${knowledge.client.name}\nSegmento: ${knowledge.client.segment ?? "-"}\nRegião: ${knowledge.client.profile?.region ?? "-"}\n\n## Tarefa\n` +
      `Você é o agente de DATAS. Liste datas comemorativas, sazonais e eventos de ${MONTH_LABELS[month - 1]} de ${year} relevantes para este cliente (segmento, região e público). ` +
      `Só datas dentro do mês. Não invente eventos locais que você não conheça; sem pesquisa na web, fique nas datas nacionais e setoriais conhecidas.\n` +
      `Responda só com JSON: {"events":[{"date":"AAAA-MM-DD","title":string,"relevance":string}]}`,
      "default", signal).then((r) => { done.push("Datas do mês levantadas"); return r; }),
  ]);
  const events = (dates.events ?? []).filter((e) => isDateInMonth(e.date, year, month));

  progress("Agente de conteúdo montando o calendário…");
  const brief = `${cfg}\n\n## Estratégia do mês\n${JSON.stringify(strategy)}\n\n## Datas do mês\n${events.map((e) => `- ${e.date}: ${e.title} — ${e.relevance ?? ""}`).join("\n") || "(nenhuma)"}`;
  const contentPrompt = (extra = "") =>
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-strategist", "hook-writer"])}\n\n${ctx}\n\n## Tarefa\nVocê é o agente de CONTEÚDO. Crie o calendário editorial completo com exatamente ${config.frequency} pautas, ` +
    `NO MÁXIMO 1 PUBLICAÇÃO POR DIA (nunca duas pautas na mesma data), usando ${config.flexibleDates ? "como base" : "só"} estas datas: ${eligibleDates(year, month, config.weekdays).join(", ")}. ` +
    (config.flexibleDates ? `Você PODE usar outro dia do mês quando a pauta for ligada a uma data comemorativa, sazonal ou específica listada em "Datas do mês" (ex.: publicar no próprio dia do evento), explicando na justificativa; sem esse motivo, fique nas datas base. ` : "") +
    `Alterne os formatos ao longo do mês (evite o mesmo formato em dias seguidos), ` +
    `respeitando formatos, funil, dias da semana, datas e o histórico. Equilibre conteúdos educativos, institucionais, comerciais, de autoridade e de relacionamento.\n\n${brief}${extra}\n\n` +
    `Responda só com JSON: {"items":[${ITEM_SHAPE}]}`;
  let raw = await askJson<{ items: PlanItem[] }>(sample, contentPrompt(), tierFor(skills, ["content-strategist"], "complex"), signal);
  const special = events.map((e) => e.date);
  let items = normalizeItems(raw.items ?? [], config, year, month, special);
  done.push(`${items.length} pautas criadas`);

  progress("Agente de revisão avaliando o planejamento…");
  const reviewPrompt = (list: PlanItem[]) =>
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-reviewer"])}\n\n${ctx}\n\n## Tarefa\nVocê é o agente de REVISÃO. Avalie o planejamento: repetição com o histórico, equilíbrio do funil e dos tipos, tom de voz, palavras proibidas, ganchos e CTAs. ` +
    `Marque "blocking" só o que impede aprovar.\n\n${cfg}\n\n## Pautas\n${JSON.stringify(list.map((it, i) => ({ i, ...it })))}\n\n` +
    `Responda só com JSON: {"score": número de 0 a 10, "approved": boolean, "summary": string, "issues":[{"item": número (índice da pauta, -1 para o geral), "severity":"blocking"|"suggestion", "problem": string, "fix": string}]}`;
  let review = await askJson<NonNullable<Strategy["review"]> & { approved: boolean }>(sample, reviewPrompt(items), tierFor(skills, ["content-reviewer"], "default"), signal);
  done.push(`Revisão: nota ${review.score}/10`);

  const blocking = (review.issues ?? []).filter((i) => i.severity === "blocking");
  if (!review.approved && blocking.length) {
    progress("Ajustando as pautas apontadas pela revisão…");
    raw = await askJson<{ items: PlanItem[] }>(sample, contentPrompt(`\n\n## Versão anterior\n${JSON.stringify(items)}\n\n## Corrija estes problemas\n${blocking.map((b) => `- pauta ${b.item}: ${b.problem} → ${b.fix}`).join("\n")}`), tierFor(skills, ["content-strategist"], "complex"), signal);
    items = normalizeItems(raw.items ?? [], config, year, month, special);
    review = await askJson(sample, reviewPrompt(items), "default", signal);
    done.push(`Ajustado — nova nota ${review.score}/10`);
  }
  onProgress({ step: "Gravando…", done: [...done] });
  return { items, events, strategy: { ...strategy, review: { score: review.score, summary: review.summary, issues: review.issues ?? [] } } };
}

// ─────────────────────────── Edição com IA ───────────────────────────

export const FIELD_LABELS = {
  title: "Título interno", theme: "Tema", hook: "Gancho principal", approach: "Abordagem criativa", centralMessage: "Mensagem central",
  cta: "CTA", rationale: "Justificativa estratégica", audience: "Público-alvo", outline: "Estrutura", caption: "Legenda complementar",
} as const;
export type EditableField = keyof typeof FIELD_LABELS;

export async function regenerateFields(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, item: PlanItem, fields: EditableField[], instruction: string) {
  const shape = fields.map((f) => `"${f}": ${f === "outline" ? "string[]" : "string"}`).join(", ");
  return askJson<Partial<PlanItem>>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-strategist", "copywriter"])}\n\n${clientContext(knowledge, { references: false })}\n\n## Tarefa\n` +
    `Reescreva APENAS estes campos da pauta: ${fields.map((f) => FIELD_LABELS[f]).join(", ")}. Os demais campos não mudam; mantenha coerência com eles.\n` +
    (instruction ? `Orientação: ${instruction}\n` : "") + `\n## Pauta\n${JSON.stringify(item)}\n\nResponda só com JSON: {${shape}}`,
    "default");
}

export interface ChatOperation { action: "UPDATE" | "ADD" | "REMOVE"; id?: string; changes?: Partial<PlanItem>; item?: PlanItem }

export async function planChat(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, config: PlanConfig, year: number, month: number,
  items: (PlanItem & { id: string })[], turns: { role: "user" | "assistant"; content: string }[]) {
  const rules =
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-strategist", "funnel-strategist", "copywriter"])}\n\n${clientContext(knowledge, { references: false })}\n\n` +
    `## Seu papel\nVocê é o assistente do planejamento editorial abaixo. O usuário pede alterações. Responda com as operações necessárias: ` +
    `UPDATE (id + só os campos que mudam), ADD (pauta completa no formato ${ITEM_SHAPE}) ou REMOVE (id). Não altere o que não foi pedido. Se for só uma pergunta, responda sem operações.\n\n` +
    `${configText(config, year, month)}\n\n## Pautas atuais\n${JSON.stringify(items)}\n\n` +
    `Responda só com JSON: {"reply": string (curta, ao usuário), "operations": [{"action":"UPDATE"|"ADD"|"REMOVE","id"?:string,"changes"?:{...},"item"?:{...}}]}`;
  return (await sample.json([{ role: "user", content: rules }, ...turns], { modelTier: "default", cache: false })) as { reply: string; operations: ChatOperation[] };
}

// ─────────────────────────── Produção ───────────────────────────

const COPY_SKILLS: Record<Format, string[]> = {
  FEED: ["copywriter", "hook-writer", "social-media-editor", "instagram-seo"],
  PHOTO: ["copywriter", "hook-writer", "social-media-editor", "instagram-seo"],
  CAROUSEL: ["carousel-specialist", "hook-writer", "copywriter", "social-media-editor", "instagram-seo"],
  REELS: ["reels-scriptwriter", "hook-writer", "storytelling-specialist", "social-media-editor", "instagram-seo"],
  STORIES: ["story-writer", "hook-writer", "copywriter", "social-media-editor"],
};
/** Skill do tipo de conteúdo da pauta (educativo, bastidores, prova social). Só entra se estiver publicada. */
const TYPE_SKILLS: Record<string, string> = {
  EDUCATIVO: "educational-content", INSTITUCIONAL: "behind-the-scenes", RELACIONAMENTO: "behind-the-scenes",
  COMERCIAL: "social-proof", AUTORIDADE: "social-proof",
};

export function copySkillsFor(format: Format, contentType?: string | null) {
  const extra = contentType ? TYPE_SKILLS[contentType] : undefined;
  return extra ? [...COPY_SKILLS[format], extra] : COPY_SKILLS[format];
}

export async function generateCopy(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, instruction = "", signal?: AbortSignal): Promise<Copy> {
  const shapes: Record<Format, string> = {
    FEED: `{"headline": string, "artText": string, "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    PHOTO: `{"headline": string, "artText": string, "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    CAROUSEL: `{"headline": string, "slides": [{"title": string, "text": string, "visual": string}], "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    REELS: `{"headline": string, "script": {"hook": string, "duration": number (duração total em segundos), "narration": string (texto corrido completo da narração, do jeito que será falado), "scenes": [{"seconds": number (duração da cena), "narration": string (fala da cena), "visual": string (o que aparece / como gravar), "onScreenText": string}], "audio": string, "recordingTips": string[]}, "caption": string, "cta": string, "hashtags": string[]}`,
    STORIES: `{"headline": string, "stories": [{"text": string, "media": string, "interaction": string}], "cta": string}`,
  };
  const slugs = copySkillsFor(c.format, c.contentType);
  return askJson<Copy>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, slugs)}\n\n${clientContext(knowledge, { files: true })}\n\n## Tarefa\n` +
    `Produza o conteúdo final desta pauta no formato ${c.format}. Siga o briefing; use imagens do banco do cliente quando fizer sentido (cite os ids em imageIds). ` +
    `${COPY_RULES}\n\nA legenda ("caption") é COMPLEMENTAR: Legenda complementar: aprofunda, contextualiza ou conta a história por trás da peça e conduz ao CTA; NUNCA repete o texto que já está na arte, nos slides ou falado no vídeo. Se o briefing já traz uma legenda, parta dela.` +
    (instruction ? `\nOrientação: ${instruction}` : "") +
    `\n\n## Briefing\n${JSON.stringify({ title: c.title, theme: c.theme, date: c.date, objective: c.objective, funnelStage: c.funnelStage, contentType: c.contentType, ...c.body })}` +
    (c.copy ? `\n\n## Versão atual (melhore a partir dela)\n${JSON.stringify(c.copy)}` : "") +
    `\n\nResponda só com JSON: ${shapes[c.format]}`,
    tierFor(skills, slugs, "default"), signal);
}

export type ContentReview = { score: number; approved: boolean; issues: { severity: string; field: string; problem: string; fix: string }[] };
/** Auditoria do texto: só o texto (arte e imagens têm auditoria própria), pelas MESMAS regras de quem escreve. */
export async function reviewContent(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy | null = c.copy ?? null): Promise<ContentReview> {
  const r = await askJson<ContentReview>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-reviewer"])}\n\n${clientContext(knowledge)}\n\n${COPY_RULES}\n\n## Tarefa\nAudite o TEXTO deste conteúdo antes da validação humana, regra por regra. Avalie só o texto: não comente design, imagens, arquivos ou elementos visuais (eles têm auditoria própria). ` +
    `Cada problema aponta a regra descumprida (field = campo do texto) e traz a correção pronta em "fix". ` +
    `Nota: 10 = pronto para publicar; 9 = ajustes mínimos; 8 = 1 ou 2 sugestões; 6–7 = problemas que precisam ser corrigidos; abaixo de 6 = regra importante descumprida. Qualquer violação das regras 1, 2 ou 5 é "blocking".\n\n` +
    `${JSON.stringify({ title: c.title, format: c.format, briefing: c.body, copy })}\n\n` +
    `Responda só com JSON: {"score": número 0-10, "approved": boolean (true só se não houver blocking e a nota for 8.5 ou mais), "issues":[{"severity":"blocking"|"suggestion","field": string, "problem": string, "fix": string}]}`,
    "default");
  const issues = Array.isArray(r?.issues) ? r.issues.filter((i) => i && i.problem) : [];
  const score = Math.max(0, Math.min(10, Number(r?.score) || 0));
  return { score, issues, approved: score >= 8.5 && !issues.some((i) => i.severity === "blocking") };
}

/**
 * Texto com auditoria antes da entrega: escreve, audita pelas mesmas regras e corrige o que o auditor apontar
 * (até 2 rodadas) — só entrega quando passa (nota ≥ 8,5 sem bloqueios) ou esgota as rodadas.
 * Devolve também os problemas da 1ª versão, para virarem lição na memória.
 */
export async function generateCopyAudited(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, instruction = "", onStep?: (s: string) => void, signal?: AbortSignal): Promise<{ copy: Copy; review: ContentReview & { firstScore: number; rounds: number }; lessons: string[] }> {
  onStep?.("Claude escrevendo o texto…");
  let copy = await generateCopy(sample, skills, knowledge, c, instruction, signal);
  onStep?.("Auditando o texto…");
  let review = await reviewContent(sample, skills, knowledge, c, copy);
  const firstScore = review.score;
  const lessons = review.issues.map((i) => `[${i.field}] ${i.problem}`);
  let rounds = 0;
  while (!review.approved && review.issues.length && rounds < 2) {
    rounds++;
    onStep?.(`Corrigindo o que a auditoria apontou (rodada ${rounds})…`);
    copy = await applyReviewFixes(sample, skills, knowledge, c, copy, review.issues);
    onStep?.("Auditando de novo…");
    review = await reviewContent(sample, skills, knowledge, c, copy);
  }
  return { copy, review: { ...review, firstScore, rounds }, lessons };
}

/** Aplica só as correções escolhidas (e editadas) pela equipe a partir da revisão; o resto da copy não muda. */
export async function applyReviewFixes(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fixes: { field: string; problem: string; fix: string }[]): Promise<Copy> {
  const r = await askJson<Partial<Copy>>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["copywriter", "content-reviewer"])}\n\n${clientContext(knowledge)}\n\n## Tarefa\n` +
    `Aplique SOMENTE as correções abaixo, aprovadas pela equipe, na copy deste post (${c.format}). Siga a orientação de cada correção como está escrita (a equipe pode ter editado). ` +
    `Não mude nenhum outro trecho: campos e frases que as correções não tocam ficam idênticos. Mantenha o tom da marca e as palavras proibidas fora.\n\n${COPY_RULES}` +
    `\n\n## Correções aprovadas\n${fixes.map((x, i) => `${i + 1}. [${x.field}] ${x.problem} → ${x.fix}`).join("\n")}` +
    `\n\n## Briefing\n${JSON.stringify({ title: c.title, ...c.body })}` +
    `\n\n## Copy atual (JSON)\n${JSON.stringify(copy)}` +
    `\n\nResponda só com o JSON COMPLETO da copy corrigida, com as mesmas chaves da copy atual.`,
    "default");
  if (!r || typeof r !== "object") throw new Error("O Claude não devolveu a copy corrigida.");
  // Só aceita chaves que já existiam (evita perder campos ou inventar estrutura)
  const next: Copy = { ...copy };
  for (const k of Object.keys(copy) as (keyof Copy)[]) if (r[k] !== undefined && r[k] !== null) (next as Record<string, unknown>)[k] = r[k];
  return next;
}

// ─────────────────────────── Manual da marca ───────────────────────────

export interface ExtractedBrand {
  colors: { name: string; hex: string; role: "primary" | "secondary" | "accent" | "neutral" }[];
  primaryFont: string; secondaryFont: string; typographyNotes: string; graphicStyle: string; textures: string;
  logoUsage: string; photographicStyle: string; visualGuidelines: string; summary: string; missing: string[];
}

/** Lê o manual da marca (texto + imagens das páginas) e extrai a identidade visual. */
export async function extractBrandFromManual(sample: SampleFn, title: string, text: string, pages: Blob[]): Promise<ExtractedBrand> {
  const r = (await sample.json(
    `Você é diretor de arte. Leia o manual da marca "${title}" (texto extraído abaixo e imagens de algumas páginas, quando houver) e extraia a identidade visual.\n` +
    `Regras: use só o que está no manual; não invente. Cores em HEX (#RRGGBB) — se o manual trouxer só RGB ou CMYK, converta para HEX; se só houver a amostra visual, estime o HEX a partir da imagem e diga isso em "missing". ` +
    `Classifique cada cor como primary, secondary, accent ou neutral. Fontes: nome da família principal e secundária. ` +
    `Escreva os campos de texto em português, objetivos, prontos para orientar quem cria peças. Campo vazio quando o manual não trata do assunto.\n\n` +
    `<manual>\n${text.slice(0, 120_000) || "(sem texto extraível; use as imagens)"}\n</manual>\n\n` +
    `Responda só com JSON: {"colors":[{"name":string,"hex":"#RRGGBB","role":"primary"|"secondary"|"accent"|"neutral"}],"primaryFont":string,"secondaryFont":string,` +
    `"typographyNotes":string (pesos, hierarquia, usos),"graphicStyle":string,"textures":string (texturas, padrões e grafismos),"logoUsage":string (versões, área de proteção, tamanho mínimo, fundos, usos proibidos),` +
    `"photographicStyle":string,"visualGuidelines":string (composição, o que evitar),"summary":string (2 a 4 frases),"missing":string[] (o que o manual não informa ou foi estimado)}`,
    { modelTier: "default", images: pages.length ? pages : undefined })) as Partial<ExtractedBrand>;
  const roles = ["primary", "secondary", "accent", "neutral"];
  const colors = (r.colors ?? [])
    .map((c) => ({ name: String(c?.name ?? "").trim(), hex: String(c?.hex ?? "").trim().toUpperCase(), role: (roles.includes(c?.role) ? c.role : "secondary") as ExtractedBrand["colors"][number]["role"] }))
    .filter((c) => /^#[0-9A-F]{6}$/.test(c.hex))
    .filter((c, i, all) => all.findIndex((x) => x.hex === c.hex) === i)
    .slice(0, 16);
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    colors, primaryFont: str(r.primaryFont), secondaryFont: str(r.secondaryFont), typographyNotes: str(r.typographyNotes), graphicStyle: str(r.graphicStyle),
    textures: str(r.textures), logoUsage: str(r.logoUsage), photographicStyle: str(r.photographicStyle), visualGuidelines: str(r.visualGuidelines),
    summary: str(r.summary), missing: Array.isArray(r.missing) ? r.missing.map(String).slice(0, 12) : [],
  };
}

// ─────────────────────────── Arquivos ───────────────────────────

export async function analyzeImage(sample: SampleFn, image: Blob, title: string) {
  const r = (await sample.json(
    `Analise esta imagem do banco de imagens de um cliente de marketing ("${title}") para catalogação e busca. ` +
    `Descreva em uma frase; liste pessoas (sem identificar quem são), produtos e ambientes; e gere de 5 a 12 palavras-chave em português, minúsculas.\n` +
    `Responda só com JSON: {"description": string, "people": string[], "products": string[], "environments": string[], "tags": string[]}`,
    { modelTier: "quick", images: [image] })) as { description: string; people?: string[]; products?: string[]; environments?: string[]; tags?: string[] };
  const tags = Array.from(new Set([...(r.tags ?? []), ...(r.people ?? []), ...(r.products ?? []), ...(r.environments ?? [])].map((t) => String(t).trim().toLowerCase()).filter(Boolean))).slice(0, 30);
  return { description: String(r.description ?? ""), tags };
}

export async function summarizeDocument(sample: SampleFn, title: string, text: string) {
  const r = (await sample.json(
    `Leia o material institucional "${title}" de um cliente de marketing. Resuma com fidelidade em até 300 palavras, com foco no que importa para o marketing, ` +
    `e liste os fatos objetivos úteis (produtos, preços, diferenciais, números, políticas, públicos). Não acrescente nada que não esteja no texto.\n\n<documento>\n${text.slice(0, 150_000)}\n</documento>\n\n` +
    `Responda só com JSON: {"summary": string, "keyFacts": string[]}`,
    { modelTier: "default" })) as { summary: string; keyFacts: string[] };
  return { summary: String(r.summary ?? ""), keyFacts: (r.keyFacts ?? []).map(String).slice(0, 40) };
}

export async function testSkill(sample: SampleFn, skill: Skill, v: SkillVersion, knowledge: ClientKnowledge, prompt: string) {
  const { text } = await sample(`${GENERAL_RULES}\n\n${renderSkill(skill, v)}\n\n${clientContext(knowledge, { references: false })}\n\n## Pedido\n${prompt}`, { modelTier: TIER_BY_SKILL[v.modelTier], cache: false });
  return text;
}

/** Arquivos visuais que o Claude pode posicionar no design. */
export function designFiles(files: ClientFile[]) {
  return files.filter((f) => ["IMAGE", "LOGO", "GRAPHIC_ELEMENT", "TEXTURE", "ICON", "FRAME"].includes(f.kind) && f.mimeType?.startsWith("image/"));
}

/** Imagem pequena (JPEG/PNG) para o Claude ver — referências, logos e a própria arte renderizada. */
export async function smallImage(url: string, maxSide = 768): Promise<Blob | null> {
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, c.width, c.height); // logo transparente aparece sobre cinza médio
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b), "image/jpeg", 0.85));
  } catch { return null; }
}

const ART_DIRECTION = `## Padrão de qualidade (agência premium — inegociável)
- CONTRASTE: todo texto e todo logo precisam se destacar do que está imediatamente atrás. Nunca logo/texto escuro sobre fundo escuro nem claro sobre claro. Sobre foto, aplique um degradê ou uma faixa por trás do texto para garantir leitura. Use a versão do logo indicada para o fundo (veja o tom de cada arquivo).
- HIERARQUIA VISUAL: um único ponto focal por peça; ordem de leitura clara (título → apoio → CTA → assinatura). Tamanhos com contraste nítido entre os níveis (título ≥ 2× o texto).
- HIERARQUIA TIPOGRÁFICA: família principal em peso forte no título; pesos leves/regulares no texto; no máximo 2 famílias; caixa alta só em textos curtos (CTA, rótulos) com espaçamento levemente aberto.
- PROFUNDIDADE E DETALHES: trabalhe em planos — fundo (cor/textura/foto), formas de apoio (blocos, círculos, faixas, molduras finas), conteúdo e acabamentos (sombras suaves, degradês sutis, contornos finos, pequenos grafismos da marca, numeração de slide "01/05", selo ou assinatura com o logo). Evite composição chapada com só um retângulo e um texto.
- HARMONIA: paleta da marca com proporção ~60/30/10 (dominante, apoio, destaque); alinhamentos em grid de 12 colunas com margem de 80px; respiro generoso; elementos alinhados entre si; consistência de estilo entre todas as peças do carrossel.
- IDENTIDADE E REFERÊNCIAS: siga o estilo gráfico, texturas, uso do logo e diretrizes da identidade; inspire-se nas referências visuais enviadas (composição, tratamento de foto, densidade), sem copiar.
- FOTO: o cliente tem fotos reais no banco — use-as. Sempre que houver foto adequada (veja as descrições), coloque ao menos uma com protagonismo (cover), recorte intencional e tratamento (degradê/sobreposição) para integrar com a marca. Só resolva sem foto se nenhuma servir ao tema ou se a equipe pedir.`;

const LAYER_SHAPE = `{"type": "rect"|"ellipse", "name": string, "x": number, "y": number, "w": number, "h": number, "fill": "#RRGGBB", "radius": number, "opacity": number, "gradient": {"from": "#RRGGBB", "to": "#RRGGBB", "angle": number, "fromOpacity": number, "toOpacity": number} | null, "stroke": {"color": "#RRGGBB", "width": number} | null, "shadow": {"color": "#RRGGBB", "blur": number, "x": number, "y": number, "opacity": number} | null} | ` +
  `{"type": "image", "name": string, "fileId": string, "x": number, "y": number, "w": number, "h": number, "fit": "cover"|"contain", "radius": number, "opacity": number, "shadow": {...} | null} | ` +
  `{"type": "icon", "name": string, "icon": string (nome da biblioteca de ícones), "x": number, "y": number, "w": number, "h": number, "color": "#RRGGBB", "strokeWidth": number (1–3), "opacity": number} | ` +
  `{"type": "text", "name": string, "text": string, "x": number, "y": number, "w": number, "h": number, "fontFamily": string, "fontSize": number, "fontWeight": number, "fontStyle": "normal"|"italic", "uppercase": boolean, "letterSpacing": number, "color": "#RRGGBB", "align": "left"|"center"|"right", "lineHeight": number, "shadow": {...} | null}`;

/** Chama o Claude com imagens; se esta visualização recusar imagens, repete só com o texto. */
async function jsonWithImages<T>(sample: SampleFn, prompt: string, tier: Tier, images: Blob[]): Promise<T> {
  if (!images.length) return (await sample.json(prompt, { modelTier: tier })) as T;
  try { return (await sample.json(prompt, { modelTier: tier, images })) as T; }
  catch (e) {
    if (!["images_unavailable", "image_rejected", "too_large", "invalid_request"].includes((e as { code?: string })?.code ?? "")) throw e;
    return (await sample.json(prompt, { modelTier: tier })) as T;
  }
}

/** Cria UMA pauta para uma data comemorativa/sazonal do mês, no padrão do planejamento. */
export async function createEventItem(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, config: PlanConfig, year: number, month: number, event: PlanEvent, date: string): Promise<PlanItem> {
  const r = await askJson<{ item?: PlanItem }>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-strategist", "hook-writer", "trend-researcher"])}\n\n${clientContext(knowledge, { references: false })}\n\n## Tarefa\n` +
    `Crie UMA pauta para a data "${event.title}" (${event.date})${event.relevance ? ` — relevância: ${event.relevance}` : ""}, a ser publicada em ${date}. ` +
    `Ligue a data ao negócio do cliente de forma autêntica (nada de "feliz dia" genérico); se for data sensível ou de causa, trate com respeito e sem promoção. ` +
    `Use um dos formatos permitidos: ${config.formats.join(", ")}.\n\n${configText(config, year, month)}\n\nResponda só com JSON: {"item": ${ITEM_SHAPE}}`,
    tierFor(skills, ["content-strategist"], "default"));
  if (!r?.item?.title) throw new Error("O Claude não devolveu a pauta. Tente de novo.");
  const [fixed] = normalizeItems([{ ...r.item, date }], { ...config, frequency: 1, formatCounts: undefined, flexibleDates: true }, year, month, [date]);
  return { ...fixed, date };
}

export interface DesignConcept { style: string; idea: string; focal?: string; composition?: string; imagery?: string; elements?: string[]; depth?: string; typography?: string; slides?: string[]; avoid?: string[] }
/** Estilos de composição da Diretriz de Direção de Arte (alternados entre os posts do cliente). */
export const DESIGN_STYLES = ["editorial e sofisticado", "minimalista com impacto", "publicitário e comercial", "fotográfico e conceitual", "tipográfico e experimental", "ilustrativo", "infográfico", "composição em camadas", "recortes e sobreposições"];
export interface DesignResult { designs: Design[]; review?: { score: number; summary: string; firstScore?: number; rounds?: number; issues?: string[] }; concept?: DesignConcept | null; lessons?: string[] }

/** Diretor de arte + designer gráfico: monta as peças em camadas editáveis, revisa vendo a arte renderizada e corrige. */
/** Cria o design do post (motor HTML/CSS, com conceito, revisão renderizada e conferência do texto). */
export async function generateDesign(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, instruction = "", onStep?: (s: string) => void): Promise<DesignResult> {
  return generateHtmlDesign(sample, skills, knowledge, c, copy, fonts, instruction, onStep);
}

/** Motor anterior (camadas em JSON) — mantido só como referência; designs antigos continuam editáveis no estúdio. */
export async function generateLayerDesign(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, instruction = "", onStep?: (s: string) => void): Promise<DesignResult> {
  const size = SIZES[c.format];
  const pieces = c.format === "CAROUSEL" ? Math.max(1, Math.min(10, copy.slides?.length ?? 1)) : c.format === "STORIES" ? Math.max(1, Math.min(5, copy.stories?.length ?? 1)) : 1;
  const files = designFiles(knowledge.files);
  const brand = knowledge.client.brand ?? {};
  onStep?.("Analisando logos, imagens e referências…");
  const tones = await tonesFor(files);
  // Prioridade na lista: logos, fotos com descrição (o Claude sabe o que tem nelas), depois o resto
  const rank = (f: ClientFile) => (f.kind === "LOGO" ? 0 : f.kind === "IMAGE" && f.aiDescription ? 1 : f.kind === "IMAGE" ? 3 : 2);
  const ordered = [...files].sort((a, b) => rank(a) - rank(b));
  // Logos com margem transparente: informa a proporção da parte visível (é ela que ocupa a caixa)
  const visible = new Map<string, string>();
  for (const f of ordered.filter((x) => x.kind === "LOGO").slice(0, 6)) {
    try { const img = await loadImage(f.url); const b = visibleBox(img); if (b.w < img.width || b.h < img.height) visible.set(f.id, `parte visível ${Math.round(b.w)}×${Math.round(b.h)} (proporção ${(b.w / b.h).toFixed(2)}:1)`); } catch { /* sem medida */ }
  }
  const fileList = [...ordered.filter((f) => f.kind === "LOGO").slice(0, 6), ...ordered.filter((f) => f.kind !== "LOGO")].slice(0, 40).map((f) => {
    const tone = toneLabel(tones.get(f.id) ?? { lum: 0.5, transparent: false, known: false });
    return `- ${f.id} · ${f.kind} · ${f.title}${visible.get(f.id) ? ` · ${visible.get(f.id)}` : f.width ? ` · ${f.width}×${f.height}` : ""}${tone ? ` · ${tone}` : ""}${f.aiDescription ? ` · ${f.aiDescription}` : ""}${f.tags?.length ? ` · ${f.tags.join(", ")}` : ""}`;
  }).join("\n");

  // O Claude vê as referências visuais e os logos (dentro do limite de imagens desta visualização)
  const caps = await sample.limits().catch(() => null);
  const maxImgs = Math.min(5, caps?.images?.maxCount ?? 0);
  const visuals: { label: string; url: string }[] = [
    ...knowledge.references.filter((r) => r.fileUrl && (r.fileMime ?? "").startsWith("image/")).sort((a, b) => Number(b.type === "DESIGN") - Number(a.type === "DESIGN")).slice(0, 3).map((r) => ({ label: `referência visual "${r.title}"${r.notes ? ` (${r.notes})` : ""}`, url: r.fileUrl! })),
    ...files.filter((f) => f.kind === "LOGO").slice(0, 2).map((f) => ({ label: `logo ${f.id} "${f.title}" (mostrado sobre cinza)`, url: f.url })),
  ].slice(0, maxImgs);
  const blobs = (await Promise.all(visuals.map((v) => smallImage(v.url)))).map((b, i) => (b ? { b, label: visuals[i].label } : null)).filter(Boolean) as { b: Blob; label: string }[];

  // Texto obrigatório de cada peça (vem da copy aprovada; o design não pode inventar outro)
  const spec = artTextsFor(c.format, copy, pieces);
  const extras = [knowledge.client.name, knowledge.client.profile?.website ?? "", knowledge.client.profile?.website?.replace(/^https?:\/\/(www\.)?/, "") ?? ""].map((x) => String(x ?? "").trim()).filter(Boolean);
  const slugs = ["art-director", "graphic-designer"];
  // 1) Conceito criativo do diretor de arte (estilo variado em relação aos posts recentes do cliente)
  onStep?.("Diretor de arte definindo o conceito…");
  const recentStyles = knowledge.history.filter((x) => x.id !== c.id && x.designConcept?.style).sort((a, z) => (z.designAt ?? z.updatedAt ?? "").localeCompare(a.designAt ?? a.updatedAt ?? "")).slice(0, 6).map((x) => x.designConcept!.style);
  let concept: DesignConcept | null = null;
  try {
    concept = (await sample.json(
      `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director"])}\n\n${clientContext(knowledge, { history: false })}\n\n## Tarefa\n` +
      `Defina o CONCEITO de direção de arte desta peça (${c.format}, ${pieces} peça(s), ${size.width}×${size.height}px) antes de qualquer layout. Considere segmento, posicionamento, público, objetivo, mensagem principal e identidade. ` +
      `Escolha UM estilo entre: ${DESIGN_STYLES.join("; ")}.` +
      (recentStyles.length ? ` Os últimos posts deste cliente usaram: ${recentStyles.join("; ")} — escolha um estilo diferente, a não ser que a mensagem exija.` : "") +
      ` Indique quais fotos do banco servem à mensagem (ids), como tratá-las (recorte, máscara, sobreposição, enquadramento), os elementos gráficos (ícones, grafismos, texturas, padrões) com função, os planos de profundidade, o tratamento tipográfico (palavra de destaque, contraste de peso/tamanho) e, em carrossel, o arranjo de cada slide dentro de um sistema consistente.` +
      `\n\n## Texto obrigatório por peça\n${artTextSpec(spec)}` +
      `\n\n## Briefing\n${JSON.stringify({ title: c.title, ...c.body, caption: undefined })}` +
      `\n\n## Indicação visual da copy\n${JSON.stringify((copy.slides ?? []).map((x) => x.visual ?? ""))}` +
      `\n\n## Arquivos visuais disponíveis\n${fileList || "(nenhum)"}` +
      `\n\n## Ícones disponíveis\n${Object.keys(ICONS).join(", ")}` +
      (instruction ? `\n\nOrientação da equipe: ${instruction}` : "") +
      `\n\nResponda só com JSON: {"style": string (um dos estilos), "idea": string (a ideia criativa em 1–2 frases), "focal": string, "composition": string, "imagery": string (fotos por id e tratamento), "elements": string[], "depth": string, "typography": string, "slides": string[] (arranjo de cada peça), "avoid": string[]}`,
      { modelTier: tierFor(skills, ["art-director"], "complex") })) as DesignConcept;
  } catch (e) {
    if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
    concept = null; // sem conceito, segue direto para as camadas
  }
  onStep?.("Designer construindo as peças…");
  const r = (await jsonWithImages(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, slugs)}\n\n${clientContext(knowledge, { history: false })}\n\n## Tarefa\n` +
    `Crie o design desta peça (${c.format}, ${size.width}×${size.height}px) em CAMADAS editáveis. Gere exatamente ${pieces} peça(s)` +
    (c.format === "CAROUSEL" ? " — uma por slide, na ordem, com identidade consistente entre elas (capa forte, miolo com ritmo, último slide com CTA)." : c.format === "STORIES" ? " — uma por tela." : c.format === "REELS" ? " — a capa do reels (título legível na área central, longe das bordas)." : ".") +
    `\nUse SOMENTE as cores da identidade (HEX) e SOMENTE as fontes listadas em "Tipografia da marca", com o nome exato da família. ` +
    `\nTIPOGRAFIA (obrigatório): siga as orientações de uso da tipografia da identidade visual, se houver. Construa a hierarquia combinando família, peso e tamanho: ` +
    `título/chamada com a fonte principal em peso forte (Black/ExtraBold/Bold, 80–130px), apoio/subtítulo em peso médio (Medium/SemiBold, 44–60px), texto corrido e detalhes em peso leve ou regular (Light/Regular, 34–42px), CTA com destaque (Bold, caixa alta se combinar com a marca). ` +
    `Use os pesos disponíveis de cada família (fontWeight com os valores listados) e o itálico quando existir e fizer sentido; combine a fonte principal com a secundária quando houver, sem passar de 2 famílias por peça. ` +
    `Contraste de peso e tamanho entre os níveis, entrelinha justa nos títulos (1.0–1.1) e mais aberta no texto (1.3–1.4), alinhamento consistente; mantenha a mesma escala tipográfica em todas as peças. ` +
    `\nTEXTO DA ARTE (regra mais importante): use EXATAMENTE os textos listados em "Texto obrigatório por peça", palavra por palavra, na peça indicada — não reescreva, não resuma, não traduza, não acrescente frases, selos, números ou slogans que não estejam lá (exceção: nome/@ do cliente junto do logo). Se um texto for longo, quebre em linhas ou em duas camadas, sem mudar as palavras. ` +
    `\nBRIEFING: a composição e as imagens devem comunicar o gancho, a mensagem central e a abordagem do briefing; siga a indicação visual de cada slide ("visual") quando houver. ` +
    `\nNUNCA crie retângulos ou caixas no lugar de fotos que não existem ("foto a enviar", "placeholder"): use só fotos listadas; sem foto adequada, resolva com tipografia, grafismos da marca, formas e ícones. Linhas finas são permitidas (h ou w de 1–4px) para fios, grades e colchetes. Nenhum texto pode sobrepor outro texto. ` +
    `\nNÃO coloque a legenda na arte; use imagens e logos do banco apenas pelos ids listados (nunca invente ids); se não houver imagem adequada, resolva com formas, degradês e tipografia. ` +
    `As camadas são desenhadas na ordem (a primeira fica no fundo). Coordenadas em px a partir do canto superior esquerdo; a caixa do texto (w,h) deve comportar o texto no tamanho escolhido.` +
    `\n\n${ART_DIRECTION}` +
    (instruction ? `\n\nOrientação da equipe: ${instruction}` : "") +
    (blobs.length ? `\n\n## Imagens anexadas\n${blobs.map((x, i) => `Imagem ${i + 1}: ${x.label}`).join("\n")}` : "") +
    `\n\n## Tipografia da marca\n${fontCatalogText(fonts)}` +
    `\n\n## Ícones disponíveis (use com moderação, como apoio — nunca como enfeite gratuito)\n${Object.keys(ICONS).join(", ")}` +
    `\n\n## Arquivos visuais disponíveis (o tom indica sobre qual fundo cada um funciona)\n${fileList || "(nenhum — use só formas e texto)"}` +
    (concept ? `\n\n## Conceito do diretor de arte (execute com fidelidade)\n${JSON.stringify(concept)}` : "") +
    `\n\n## Texto obrigatório por peça\n${artTextSpec(spec)}` +
    `\n\n## Copy aprovada (referência; indicação visual de cada slide em "visual")\n${JSON.stringify({ headline: copy.headline, artText: copy.artText, slides: copy.slides, stories: copy.stories, hook: copy.script?.hook, cta: copy.cta })}` +
    `\n\n## Briefing\n${JSON.stringify({ title: c.title, ...c.body, caption: undefined })}` +
    (c.designs?.length ? `\n\n## Design atual (melhore a partir dele)\n${JSON.stringify(c.designs).slice(0, 20000)}` : "") +
    `\n\nResponda só com JSON: {"designs": [{"name": string, "background": "#RRGGBB", "layers": [${LAYER_SHAPE}]}]}`,
    tierFor(skills, slugs, "complex"), blobs.map((x) => x.b))) as { designs?: Partial<Design>[] };
  const raw = Array.isArray(r?.designs) ? r.designs : [];
  if (!raw.length) throw new Error("O Claude não devolveu nenhuma peça. Tente de novo.");
  let copyCheck: CopyCheck = { fixed: 0, issues: [] };
  const polish = (list: Partial<Design>[]) => {
    // Checagem de qualidade (contraste, margens) e conferência do texto — sem desmontar o layout
    const ds = list.slice(0, pieces).map((d, i) => checkDesign(sanitizeDesign(d, c.format, brand, files, i, fonts), { files, tones, brand, fonts, fix: true }).design);
    const r = checkCopy(ds, spec, extras); copyCheck = r.check; return r.designs;
  };
  let reviewOut: { score: number; summary: string } | null = null;
  let designs = polish(raw);

  // Revisão com a arte renderizada: o diretor de arte vê o resultado e corrige
  if (maxImgs > 0) {
    onStep?.("Diretor de arte revisando a arte pronta…");
    const shown = designs.slice(0, Math.min(maxImgs, 4));
    const renders = (await Promise.all(shown.map((d) => designToPng(d, files, { type: "image/jpeg", maxSide: 640 }).catch(() => null)))).filter(Boolean) as Blob[];
    if (renders.length) {
      try {
        const rv = (await sample.json(
          `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director"])}\n\nVocê é o DIRETOR DE ARTE fazendo a revisão final. As imagens anexadas são ${renders.length} peça(s) renderizada(s) deste design (na ordem), para o cliente ${knowledge.client.name}.` +
          `\nAvalie com rigor: contraste (texto e logo legíveis sobre o que está atrás), hierarquia visual e tipográfica, harmonia de cores (só a paleta da marca), alinhamento e respiro, profundidade e acabamento, consistência entre peças, aderência à identidade e às referências, texto cortado ou fora da caixa.` +
          `\nCRITÉRIO FINAL — responda mentalmente às 7 perguntas e, se alguma for "não", refaça: chamaria atenção num feed profissional? existe uma ideia criativa? a direção de arte valoriza a mensagem? imagens e elementos bem resolvidos? tipografia com personalidade e hierarquia? respeita a marca sem ficar repetitiva? qualidade de boa agência? Se parecer template automático (só texto em fundo chapado, tudo centralizado, mesma fórmula), refaça seguindo o conceito.` +
          (concept ? `\n\n## Conceito aprovado\n${JSON.stringify(concept)}` : "") +
          `\nDevolva o design CORRIGIDO (mesmo número de peças, mesmos ids de arquivos, mesmas fontes da marca) — refaça o que for preciso para ficar em nível de agência premium. NÃO altere as palavras dos textos: eles são a copy aprovada (abaixo); só mude posição, tamanho, peso, cor e quebra de linha.` +
          `\n\n## Texto obrigatório por peça\n${artTextSpec(spec)}` +
          (copyCheck.issues.length ? `\n\n## Problemas de texto detectados (corrija junto)\n${issuesText(copyCheck.issues)}` : "") +
          `\n\n${ART_DIRECTION}\n\n## Identidade visual\n${clientContext(knowledge, { history: false, references: false }).split("## Identidade visual")[1]?.split("##")[0] ?? ""}` +
          `\n\n## Tipografia da marca\n${fontCatalogText(fonts)}\n\n## Arquivos visuais\n${fileList || "(nenhum)"}` +
          `\n\n## Design atual (JSON)\n${JSON.stringify(designs).slice(0, 60000)}` +
          `\n\nResponda só com JSON: {"score": number (0-10, antes da correção), "summary": string (o que corrigiu, curto), "designs": [{"name": string, "background": "#RRGGBB", "layers": [${LAYER_SHAPE}]}]}`,
          { modelTier: "complex", images: renders })) as { score?: number; summary?: string; designs?: Partial<Design>[] };
        if (Array.isArray(rv?.designs) && rv.designs.length) designs = polish(rv.designs.length >= designs.length ? rv.designs : [...rv.designs, ...designs.slice(rv.designs.length)]);
        reviewOut = { score: Number(rv?.score) || 0, summary: String(rv?.summary ?? "") };
      } catch (e) {
        if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
        // revisão falhou: fica com a primeira versão (já checada)
      }
    }
  }
  // Correção pontual: se ainda falta texto, há texto inventado, repetido ou sobreposto, o designer corrige só isso
  if (copyCheck.issues.length) {
    onStep?.("Designer corrigindo os textos…");
    const fixed = await runTextCorrection(sample, skills, fonts, spec, designs, copyCheck);
    if (fixed && fixed.length >= designs.length) designs = polish(fixed);
  }
  const note = copyCheckSummary(copyCheck);
  const summary = [reviewOut?.summary, note && `Texto: ${note}`].filter(Boolean).join(" · ");
  return { designs, concept, ...(summary ? { review: { score: reviewOut?.score ?? 0, summary } } : {}) };
}

/** Refaz UMA peça usando a foto escolhida pela equipe: o Claude vê a foto e ajusta a composição ao redor dela. */
export async function adaptPieceWithPhoto(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, piece: Design, photo: ClientFile, fonts: FontCatalog, instruction = ""): Promise<Design> {
  const files = designFiles(knowledge.files);
  const brand = knowledge.client.brand ?? {};
  const img = await smallImage(photo.url, 900);
  const slugs = ["art-director", "graphic-designer"];
  const prompt = `${GENERAL_RULES}\n\n${skillsText(skills, slugs)}\n\n## Tarefa\nA equipe escolheu a foto anexada (id ${photo.id}${photo.aiDescription ? ` — ${photo.aiDescription}` : ""}) para esta peça "${piece.name}" (${piece.width}×${piece.height}px) do post "${c.title}" do cliente ${knowledge.client.name}.\n` +
    `Refaça a peça usando ESSA foto com protagonismo e ajuste todo o resto ao redor dela: recorte/enquadramento (cover ou contain, posição e tamanho que valorizem o assunto da foto), degradê ou faixa para o texto ficar legível, posição dos textos fora das áreas importantes da foto (rostos, produto), cores da paleta que combinem com a foto. Mantenha os mesmos textos (mesmo conteúdo), as fontes da marca e a hierarquia.` +
    (instruction ? `\nOrientação da equipe: ${instruction}` : "") +
    `\n\n${ART_DIRECTION}\n\n## Identidade visual\n${clientContext(knowledge, { history: false, references: false }).split("## Identidade visual")[1]?.split("##")[0] ?? ""}` +
    `\n\n## Tipografia da marca\n${fontCatalogText(fonts)}\n\n## Ícones disponíveis\n${Object.keys(ICONS).join(", ")}` +
    `\n\n## Peça atual (JSON)\n${JSON.stringify(piece).slice(0, 30000)}` +
    `\n\nResponda só com JSON: {"design": {"name": string, "background": "#RRGGBB", "layers": [${LAYER_SHAPE}]}} — a foto entra como camada {"type": "image", "fileId": "${photo.id}", ...}.`;
  const r = await jsonWithImages<{ design?: Partial<Design> }>(sample, prompt, tierFor(skills, slugs, "complex"), img ? [img] : []);
  if (!r?.design) throw new Error("O Claude não devolveu a peça ajustada. Tente de novo.");
  const out = sanitizeDesign(r.design, c.format, brand, files.some((f) => f.id === photo.id) ? files : [photo, ...files], 0, fonts);
  if (!out.layers.some((l) => l.fileId === photo.id)) {
    // Garantia: se o Claude esquecer, a foto entra como fundo
    out.layers.unshift({ id: "lfoto", type: "image", name: "Foto", x: 0, y: 0, w: out.width, h: out.height, fileId: photo.id, fit: "cover", opacity: 1 });
  }
  return { ...out, id: piece.id, name: piece.name };
}

export const PROFILE_KEYS = ["businessDescription", "productsServices", "differentiators", "region", "website", "marketingGoals", "positioning", "targetAudience", "personas", "toneOfVoice", "language", "recommendedWords", "forbiddenWords", "communicationRestrictions", "objections", "currentOffers", "mainCompetitors"] as const;
export interface ProfileSuggestion { at: string; fields: Partial<Record<(typeof PROFILE_KEYS)[number], string>>; sources: Partial<Record<(typeof PROFILE_KEYS)[number], string>>; segment?: string; missing: string[]; summary?: string }

/** Lê tudo o que a equipe enviou do cliente e sugere a base de conhecimento (só com o que está nas fontes). */
export async function analyzeClientProfile(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, sources: { docsText: string; extra: string; images: Blob[] }): Promise<Omit<ProfileSuggestion, "at">> {
  const k = knowledge;
  const docs = k.files.filter((f) => f.kind === "DOCUMENT" || f.kind === "BRAND_MANUAL").map((d) => `### ${d.title}\n${d.summary ?? ""}${d.keyFacts?.length ? "\n" + d.keyFacts.map((x) => `- ${x}`).join("\n") : ""}`).join("\n\n");
  const imgs = k.files.filter((f) => f.aiDescription).slice(0, 40).map((f) => `- ${f.title}: ${f.aiDescription}${f.aiTags?.length ? ` (${f.aiTags.join(", ")})` : ""}`).join("\n");
  const refs = k.references.slice(0, 20).map((r) => `- [${r.type}] ${r.title}${r.url ? ` (${r.url})` : ""}${r.notes ? ` · ${r.notes}` : ""}${r.content ? ` · ${r.content.slice(0, 400)}` : ""}`).join("\n");
  const history = k.history.filter((c) => c.status !== "ARCHIVED").slice(0, 30).map((c) => `- ${c.title}${c.copy?.caption ? ` · legenda: ${c.copy.caption.slice(0, 200)}` : ""}`).join("\n");
  const shape = PROFILE_KEYS.map((key) => `"${key}": string`).join(", ");
  const r = await jsonWithImages<{ fields?: Record<string, unknown>; sources?: Record<string, unknown>; segment?: string; missing?: string[]; summary?: string }>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["marketing-strategist"])}\n\n## Tarefa\nVocê é estrategista de marketing montando a BASE DE CONHECIMENTO do cliente "${k.client.name}"${k.client.segment ? ` (${k.client.segment})` : ""} a partir do material enviado pela equipe.\n` +
    `Preencha cada campo SOMENTE com o que está nas fontes abaixo (documentos, textos colados do site/redes, imagens anexadas, descrições de fotos, referências, histórico de posts). ` +
    `Se uma informação não aparece nas fontes, deixe o campo vazio ("") e liste-o em "missing" — NUNCA invente números, preços, prêmios, depoimentos ou diferenciais. ` +
    `Pode inferir tom de voz, linguagem e público a partir de como o cliente se comunica, deixando claro em "sources" que é inferência. ` +
    `Escreva em português, de forma objetiva e útil para criar conteúdo. Personas: uma por linha (nome, perfil, dores e desejos). Palavras recomendadas/proibidas: separadas por vírgula. ` +
    `Em "sources", para cada campo preenchido, diga em poucas palavras de onde veio (ex.: "PDF institucional", "bio do Instagram (print)", "inferido das legendas").` +
    (sources.images.length ? `\n\nImagens anexadas: ${sources.images.length} print(s)/foto(s) enviados pela equipe (site, perfil, posts, materiais).` : "") +
    `\n\n## Base atual (melhore e complete; não apague o que estiver correto)\n${JSON.stringify(k.client.profile ?? {})}` +
    `\n\n## Identidade visual cadastrada\n${JSON.stringify(k.client.brand ?? {}).slice(0, 3000)}` +
    (docs ? `\n\n## Documentos (resumos)\n${docs.slice(0, 30000)}` : "") +
    (sources.docsText ? `\n\n## Texto completo dos documentos\n${sources.docsText.slice(0, 60000)}` : "") +
    (sources.extra.trim() ? `\n\n## Material colado pela equipe (site, redes sociais, anotações)\n${sources.extra.slice(0, 40000)}` : "") +
    (imgs ? `\n\n## Fotos do banco (descrições)\n${imgs}` : "") +
    (refs ? `\n\n## Referências\n${refs}` : "") +
    (history ? `\n\n## Posts já feitos\n${history}` : "") +
    `\n\nResponda só com JSON: {"segment": string, "summary": string (2-3 frases sobre o que você entendeu do cliente), "fields": {${shape}}, "sources": {"campo": string}, "missing": string[] (campos sem informação nas fontes)}`,
    "complex", sources.images);
  const fields: ProfileSuggestion["fields"] = {}, src: ProfileSuggestion["sources"] = {};
  for (const key of PROFILE_KEYS) {
    const v = r?.fields?.[key];
    const text = Array.isArray(v) ? v.map(String).join(", ") : typeof v === "string" ? v.trim() : "";
    if (text) { fields[key] = text.slice(0, 4000); const s2 = r?.sources?.[key]; if (typeof s2 === "string") src[key] = s2.slice(0, 200); }
  }
  return { fields, sources: src, segment: typeof r?.segment === "string" ? r.segment.slice(0, 120) : undefined, missing: Array.isArray(r?.missing) ? r.missing.map(String).slice(0, 20) : [], summary: typeof r?.summary === "string" ? r.summary.slice(0, 600) : undefined };
}

export function emptyBody(): ContentBody {
  return { audience: "", hook: "", approach: "", centralMessage: "", cta: "", rationale: "", outline: [] };
}

export { FORMATS };

/** Pede ao designer para corrigir SÓ os problemas de texto (falta, inventado, repetido, sobreposto), sem mexer no resto. */
async function runTextCorrection(sample: SampleFn, skills: Skill[], fonts: FontCatalog, spec: ReturnType<typeof artTextsFor>, designs: Design[], check: CopyCheck): Promise<Partial<Design>[] | null> {
  try {
    const fx = (await sample.json(
      `${GENERAL_RULES}\n\n${skillsText(skills, ["graphic-designer"])}\n\nCorrija SOMENTE os problemas listados neste design, mantendo todo o resto idêntico (fundo, formas, fotos, logo, cores, fontes, estilo e posição das demais camadas). ` +
      `Texto que falta entra com as mesmas palavras, numa camada própria que respeite a hierarquia (fonte, peso e tamanho coerentes com o nível do texto) e sem sobrepor nada; texto inventado sai ou é trocado pelo aprovado; texto repetido: fica uma só versão; textos sobrepostos são reposicionados ou redimensionados (a caixa precisa comportar o texto).` +
      `\n\n## Problemas\n${issuesText(check.issues)}\n\n## Texto obrigatório por peça\n${artTextSpec(spec)}\n\n## Tipografia da marca\n${fontCatalogText(fonts)}` +
      `\n\n## Design (JSON)\n${JSON.stringify(designs).slice(0, 60000)}` +
      `\n\nResponda só com JSON: {"designs": [{"name": string, "background": "#RRGGBB", "layers": [${LAYER_SHAPE}]}]}`,
      { modelTier: "default" })) as { designs?: Partial<Design>[] };
    return Array.isArray(fx?.designs) ? fx.designs : null;
  } catch (e) {
    if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
    return null;
  }
}

/** Confere os textos de um design já existente (estúdio): o que falta, inventado, repetido ou sobreposto. */
export function designTextIssues(c: Content, copy: Copy, designs: Design[], clientName: string): CopyCheck {
  return checkCopy(designs, artTextsFor(c.format, copy, designs.length), [clientName]).check;
}

/** Corrige os textos de um design existente com o designer (mantém o resto). */
export async function fixDesignTexts(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, designs: Design[]): Promise<{ designs: Design[]; remaining: string }> {
  const files = designFiles(knowledge.files), brand = knowledge.client.brand ?? {}, tones = await tonesFor(files);
  const spec = artTextsFor(c.format, copy, designs.length), extras = [knowledge.client.name];
  const first = checkCopy(designs, spec, extras).check;
  if (!first.issues.length) return { designs, remaining: "" };
  const fixed = await runTextCorrection(sample, skills, fonts, spec, designs, first);
  if (!fixed || fixed.length < designs.length) throw new Error("O Claude não devolveu a correção. Tente de novo.");
  const ds = fixed.slice(0, designs.length).map((d, i) => checkDesign(sanitizeDesign(d, c.format, brand, files, i, fonts), { files, tones, brand, fonts, fix: true }).design);
  const after = checkCopy(ds, spec, extras);
  return { designs: after.designs, remaining: copyCheckSummary(after.check) };
}
