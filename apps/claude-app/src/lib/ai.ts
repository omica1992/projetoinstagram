import { assignUniqueDates, definedCounts, eligibleDates, enforceFormatCounts, FORMAT_LABELS, FORMATS, isDateInMonth, MONTH_LABELS, type PlanConfig } from "@mibia/core/planning-base";
import type { SampleFn } from "./platform";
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
}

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
  if (prefs.length) parts.push("## Preferências aprendidas (siga sempre)", ...prefs.map((x) => `- [${x.category}] ${x.statement}`));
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

function skillsText(skills: Skill[], slugs: string[]) {
  return slugs.map((s) => skills.find((x) => x.slug === s && x.active)).filter(Boolean).map((s) => renderSkill(s!)).join("\n\n");
}
function tierFor(skills: Skill[], slugs: string[], fallback: Tier = "default"): Tier {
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
    `Dias da semana para publicar (0=domingo): ${config.weekdays.join(", ")}`,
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
export function normalizeItems(items: PlanItem[], config: PlanConfig, year: number, month: number): PlanItem[] {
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
  return assignUniqueDates(enforceFormatCounts(base, config), config, year, month);
}

/** Para edições pontuais: se a data já tem outra pauta, devolve o dia livre mais próximo (ou null se não houver). */
export function freeDateNear(date: string, taken: string[], config: PlanConfig, year: number, month: number): string | null {
  const pool = eligibleDates(year, month, config.weekdays).filter((d) => !taken.includes(d));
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
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-strategist"])}\n\n${ctx}\n\n## Tarefa\nVocê é o agente de CONTEÚDO. Crie o calendário editorial completo com exatamente ${config.frequency} pautas, ` +
    `NO MÁXIMO 1 PUBLICAÇÃO POR DIA (nunca duas pautas na mesma data), usando só estas datas: ${eligibleDates(year, month, config.weekdays).join(", ")}. ` +
    `Alterne os formatos ao longo do mês (evite o mesmo formato em dias seguidos), ` +
    `respeitando formatos, funil, dias da semana, datas e o histórico. Equilibre conteúdos educativos, institucionais, comerciais, de autoridade e de relacionamento.\n\n${brief}${extra}\n\n` +
    `Responda só com JSON: {"items":[${ITEM_SHAPE}]}`;
  let raw = await askJson<{ items: PlanItem[] }>(sample, contentPrompt(), tierFor(skills, ["content-strategist"], "complex"), signal);
  let items = normalizeItems(raw.items ?? [], config, year, month);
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
    items = normalizeItems(raw.items ?? [], config, year, month);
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
  FEED: ["copywriter", "social-media-editor"],
  PHOTO: ["copywriter", "social-media-editor"],
  CAROUSEL: ["carousel-specialist", "copywriter", "social-media-editor"],
  REELS: ["reels-scriptwriter", "storytelling-specialist", "social-media-editor"],
  STORIES: ["copywriter", "social-media-editor"],
};

export function copySkillsFor(format: Format) {
  return COPY_SKILLS[format];
}

export async function generateCopy(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, instruction = "", signal?: AbortSignal): Promise<Copy> {
  const shapes: Record<Format, string> = {
    FEED: `{"headline": string, "artText": string, "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    PHOTO: `{"headline": string, "artText": string, "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    CAROUSEL: `{"headline": string, "slides": [{"title": string, "text": string, "visual": string}], "caption": string, "cta": string, "hashtags": string[], "imageIds": string[]}`,
    REELS: `{"headline": string, "script": {"hook": string, "scenes": [{"seconds": number, "narration": string, "visual": string, "onScreenText": string}], "audio": string, "recordingTips": string[]}, "caption": string, "cta": string, "hashtags": string[]}`,
    STORIES: `{"headline": string, "stories": [{"text": string, "media": string, "interaction": string}], "cta": string}`,
  };
  const slugs = copySkillsFor(c.format);
  return askJson<Copy>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, slugs)}\n\n${clientContext(knowledge, { files: true })}\n\n## Tarefa\n` +
    `Produza o conteúdo final desta pauta no formato ${c.format}. Siga o briefing; use imagens do banco do cliente quando fizer sentido (cite os ids em imageIds). ` +
    `A legenda ("caption") é COMPLEMENTAR: Legenda complementar: aprofunda, contextualiza ou conta a história por trás da peça e conduz ao CTA; NUNCA repete o texto que já está na arte, nos slides ou falado no vídeo. Se o briefing já traz uma legenda, parta dela.` +
    (instruction ? `\nOrientação: ${instruction}` : "") +
    `\n\n## Briefing\n${JSON.stringify({ title: c.title, theme: c.theme, date: c.date, objective: c.objective, funnelStage: c.funnelStage, contentType: c.contentType, ...c.body })}` +
    (c.copy ? `\n\n## Versão atual (melhore a partir dela)\n${JSON.stringify(c.copy)}` : "") +
    `\n\nResponda só com JSON: ${shapes[c.format]}`,
    tierFor(skills, slugs, "default"), signal);
}

export async function reviewContent(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content) {
  return askJson<{ score: number; approved: boolean; issues: { severity: string; field: string; problem: string; fix: string }[] }>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["content-reviewer"])}\n\n${clientContext(knowledge)}\n\n## Tarefa\nRevise este conteúdo antes da validação humana. Verifique também se a legenda é complementar (aponte como problema se ela só repete o texto da arte, dos slides ou do vídeo).\n\n` +
    `${JSON.stringify({ title: c.title, format: c.format, briefing: c.body, copy: c.copy })}\n\n` +
    `Responda só com JSON: {"score": número 0-10, "approved": boolean, "issues":[{"severity":"blocking"|"suggestion","field": string, "problem": string, "fix": string}]}`,
    "quick");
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

export function emptyBody(): ContentBody {
  return { audience: "", hook: "", approach: "", centralMessage: "", cta: "", rationale: "", outline: [] };
}

export { FORMATS };
