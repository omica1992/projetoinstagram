import { z } from "zod";
import { prisma, type ContentFormat, type FunnelStage, type Prisma } from "@mibia/db";
import {
  assertCan, assertClientAccess, CONTENT_TYPES, distributeDates, FORMATS, FUNNEL_STAGES, funnelCounts, isDateInMonth,
  MONTH_LABELS, OBJECTIVES, planConfigSchema, type ActorContext, type PlanConfig,
} from "@mibia/core";
import { runStructuredTask } from "../llm";

/**
 * Geração do planejamento mensal (seção 5.3) com subagentes (seção 13):
 *
 *   ┌ estratégia (Marketing + Funnel Strategist) ┐
 *   ├ datas sazonais (Trend Researcher)          ├─→ conteúdo (Content Strategist) ─→ revisão (Content Reviewer)
 *   └ concorrentes (Competitor Analyst)*         ┘                                     └→ 1 rodada de ajuste se houver problema bloqueante
 *
 * Cada subagente é uma chamada separada ao Claude com Skills próprias, registrada como AiRun filha
 * de uma execução principal (PLAN_ORCHESTRATION). Tarefas independentes rodam em paralelo.
 * * só roda quando o cliente tem concorrentes cadastrados.
 */

// ─────────────────────────── Schemas de saída ───────────────────────────

export const strategySchema = z.object({
  objectives: z.array(z.object({ goal: z.string(), metric: z.string(), rationale: z.string() })),
  positioningFocus: z.string(),
  keyMessages: z.array(z.string()),
  pillars: z.array(z.object({ name: z.string(), description: z.string() })),
  journey: z.array(z.object({ stage: z.enum(FUNNEL_STAGES), audienceState: z.string(), contentRole: z.string() })),
  risks: z.array(z.string()),
});
export type PlanStrategy = z.infer<typeof strategySchema>;

export const seasonalSchema = z.object({
  events: z.array(
    z.object({
      date: z.string().describe("Data no formato AAAA-MM-DD, dentro do mês planejado"),
      title: z.string(),
      kind: z.enum(["COMMEMORATIVE", "SEASONAL", "CAMPAIGN", "EVENT"]),
      relevance: z.string().describe("Por que a data importa para este cliente e como aproveitar"),
    }),
  ),
});

export const competitorInsightsSchema = z.object({
  summary: z.string(),
  opportunities: z.array(z.object({ idea: z.string(), adaptationForClient: z.string() })),
});

export const planItemSchema = z.object({
  title: z.string().describe("Título interno curto"),
  theme: z.string(),
  date: z.string().describe("AAAA-MM-DD"),
  format: z.enum(FORMATS),
  objective: z.enum(OBJECTIVES),
  funnelStage: z.enum(FUNNEL_STAGES),
  contentType: z.enum(CONTENT_TYPES),
  audience: z.string().describe("Persona ou público deste conteúdo"),
  hook: z.string().describe("Gancho principal"),
  approach: z.string().describe("Abordagem criativa"),
  centralMessage: z.string(),
  cta: z.string(),
  rationale: z.string().describe("Justificativa estratégica: por que esta pauta, neste dia, neste formato"),
  outline: z.array(z.string()).describe("Estrutura resumida: slides do carrossel, cenas do reels, telas dos stories ou blocos do post"),
});
export type PlanItem = z.infer<typeof planItemSchema>;

export const planItemsSchema = z.object({ items: z.array(planItemSchema) });

export const reviewSchema = z.object({
  approved: z.boolean(),
  score: z.number().describe("Nota de 0 a 10"),
  summary: z.string(),
  issues: z.array(
    z.object({
      itemIndex: z.number().describe("Índice (base 0) da pauta com problema; -1 para o planejamento como um todo"),
      severity: z.enum(["blocking", "suggestion"]),
      problem: z.string(),
      fix: z.string(),
    }),
  ),
});
export type PlanReview = z.infer<typeof reviewSchema>;

// ─────────────────────────── Prompts ───────────────────────────

function monthName(month: number, year: number) {
  return `${MONTH_LABELS[month - 1]} de ${year}`;
}

export function describeConfig(config: PlanConfig, year: number, month: number) {
  const lines = [
    `Período: ${monthName(month, year)}`,
    `Quantidade de publicações: ${config.frequency}`,
    `Formatos permitidos: ${config.formats.join(", ")}`,
    `Funil: topo ${config.funnel.top}%, meio ${config.funnel.middle}%, fundo ${config.funnel.bottom}%`,
    `Objetivos: ${config.objectives.join(", ")}`,
    `Dias da semana para publicar (0=domingo): ${config.weekdays.join(", ")}`,
    config.audience && `Público/persona foco: ${config.audience}`,
    config.themes && `Temas que devem ser abordados: ${config.themes}`,
    config.campaigns && `Campanhas, ofertas e lançamentos: ${config.campaigns}`,
    config.toneOfVoice && `Ajuste de tom de voz para este mês: ${config.toneOfVoice}`,
    config.cta && `CTA esperado: ${config.cta}`,
    config.restrictions && `Restrições deste mês: ${config.restrictions}`,
    config.notes && `Orientações complementares: ${config.notes}`,
  ];
  return lines.filter(Boolean).join("\n");
}

// ─────────────────────────── Respostas simuladas ───────────────────────────

const MOCK_THEMES = [
  "Bastidores da produção", "Dúvida frequente dos clientes", "Diferencial da marca", "Dica prática", "Depoimento de cliente",
  "Mito x verdade", "Novidade do mês", "Data especial", "Oferta da semana", "História da marca", "Passo a passo", "Comparativo",
];

export function mockStrategy(clientName: string, config: PlanConfig): PlanStrategy {
  return {
    objectives: config.objectives.slice(0, 3).map((o) => ({ goal: `${o.toLowerCase()} para ${clientName}`, metric: o === "CONVERSAO" ? "mensagens e pedidos" : o === "ALCANCE" ? "contas alcançadas" : "salvamentos e comentários", rationale: "Simulado: definido a partir da configuração do mês." })),
    positioningFocus: `Reforçar os diferenciais de ${clientName} (simulado).`,
    keyMessages: ["Qualidade que se vê", "Feito com cuidado", "Perto de você"],
    pillars: [
      { name: "Educação", description: "Ensinar e tirar dúvidas" },
      { name: "Bastidores", description: "Mostrar como é feito" },
      { name: "Oferta", description: "Converter com clareza" },
    ],
    journey: [
      { stage: "TOP", audienceState: "Não conhece a marca", contentRole: "Atrair com temas úteis" },
      { stage: "MIDDLE", audienceState: "Está considerando", contentRole: "Quebrar objeções" },
      { stage: "BOTTOM", audienceState: "Pronto para comprar", contentRole: "Chamar para a ação" },
    ],
    risks: ["Excesso de conteúdo comercial (simulado)."],
  };
}

export function mockSeasonal(year: number, month: number) {
  const known: Record<number, { d: number; t: string }[]> = {
    1: [{ d: 1, t: "Ano Novo" }], 2: [{ d: 14, t: "Carnaval (data móvel)" }], 3: [{ d: 8, t: "Dia Internacional da Mulher" }, { d: 15, t: "Dia do Consumidor" }],
    4: [{ d: 21, t: "Tiradentes" }], 5: [{ d: 10, t: "Dia das Mães (2º domingo)" }], 6: [{ d: 12, t: "Dia dos Namorados" }],
    7: [{ d: 20, t: "Dia do Amigo" }], 8: [{ d: 9, t: "Dia dos Pais (2º domingo)" }], 9: [{ d: 15, t: "Dia do Cliente" }],
    10: [{ d: 12, t: "Dia das Crianças" }], 11: [{ d: 27, t: "Black Friday (última sexta)" }], 12: [{ d: 25, t: "Natal" }, { d: 31, t: "Réveillon" }],
  };
  return {
    events: (known[month] ?? []).map((e) => ({
      date: `${year}-${String(month).padStart(2, "0")}-${String(e.d).padStart(2, "0")}`,
      title: e.t,
      kind: "COMMEMORATIVE" as const,
      relevance: "Data comemorativa nacional (simulado).",
    })),
  };
}

export function mockItems(clientName: string, config: PlanConfig, year: number, month: number): PlanItem[] {
  const dates = distributeDates(year, month, config.frequency, config.weekdays);
  const counts = funnelCounts(config.frequency, config.funnel);
  const stages: PlanItem["funnelStage"][] = [
    ...Array<PlanItem["funnelStage"]>(counts.TOP).fill("TOP"),
    ...Array<PlanItem["funnelStage"]>(counts.MIDDLE).fill("MIDDLE"),
    ...Array<PlanItem["funnelStage"]>(counts.BOTTOM).fill("BOTTOM"),
  ];
  // intercala as etapas ao longo do mês
  const ordered = dates.map((_, i) => stages[(i * 7) % stages.length] ?? "TOP");
  const typeByStage = { TOP: "EDUCATIVO", MIDDLE: "AUTORIDADE", BOTTOM: "COMERCIAL" } as const;
  const userThemes = (config.themes ?? "").split(/[\n,;]/).map((t) => t.trim()).filter(Boolean);
  return dates.map((date, i) => {
    const format = config.formats[i % config.formats.length];
    const stage = ordered[i];
    const theme = userThemes[i] ?? MOCK_THEMES[i % MOCK_THEMES.length];
    return {
      title: `${theme} — ${clientName}`,
      theme,
      date,
      format,
      objective: config.objectives[i % config.objectives.length],
      funnelStage: stage,
      contentType: typeByStage[stage],
      audience: config.audience ?? "Público principal do cliente",
      hook: `Você sabia disso sobre ${theme.toLowerCase()}?`,
      approach: "Linguagem próxima, exemplo concreto do dia a dia (simulado).",
      centralMessage: `${clientName} resolve isso com qualidade.`,
      cta: config.cta ?? (stage === "BOTTOM" ? "Chame no direct" : "Salve para ver depois"),
      rationale: `Simulado: ${stage === "TOP" ? "atrai novos públicos" : stage === "MIDDLE" ? "quebra objeções" : "converte quem já conhece"} no formato ${format}.`,
      outline: format === "CAROUSEL" ? ["Capa com gancho", "Problema", "Solução", "Prova", "CTA"] : format === "REELS" ? ["0–3s gancho", "3–15s desenvolvimento", "15–25s virada", "CTA final"] : format === "STORIES" ? ["Tela 1: pergunta", "Tela 2: enquete", "Tela 3: link"] : ["Imagem principal", "Texto curto na arte", "Legenda"],
    };
  });
}

// ─────────────────────────── Validação e normalização ───────────────────────────

/**
 * Garante as regras que não dependem de bom senso do modelo: quantidade, formatos permitidos e datas no mês.
 * Datas fora do mês ou em dias não escolhidos são redistribuídas; o excesso é cortado.
 */
export function normalizeItems(items: PlanItem[], config: PlanConfig, year: number, month: number): PlanItem[] {
  const allowed = new Set(config.formats);
  const fallbackDates = distributeDates(year, month, config.frequency, config.weekdays);
  const out = items.slice(0, config.frequency).map((it, i) => ({
    ...it,
    format: allowed.has(it.format) ? it.format : config.formats[i % config.formats.length],
    date: isDateInMonth(it.date, year, month) ? it.date : fallbackDates[i],
  }));
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ─────────────────────────── Orquestração ───────────────────────────

export interface GeneratePlanResult {
  items: number;
  reviewScore: number;
  revised: boolean;
  orchestrationRunId: string;
}

export async function generatePlan(actor: ActorContext, planId: string): Promise<GeneratePlanResult> {
  assertCan(actor.role, "plan.write");
  assertCan(actor.role, "ai.use");
  const plan = await prisma.contentPlan.findUnique({ where: { id: planId }, include: { client: true } });
  if (!plan) throw new Error("Planejamento não encontrado.");
  assertClientAccess(actor, plan.client);
  const config = planConfigSchema.parse(plan.config);
  const { year, month } = plan;
  const clientId = plan.clientId;
  const configText = describeConfig(config, year, month);

  const orchestration = await prisma.aiRun.create({
    data: { agencyId: actor.agencyId, clientId, userId: actor.userId, task: "PLAN_ORCHESTRATION", model: "orquestrador", status: "RUNNING", prompt: configText },
  });
  const common = { actor, clientId, parentRunId: orchestration.id };

  try {
    await prisma.contentPlan.update({ where: { id: planId }, data: { status: "GENERATING", generationError: null } });
    const competitorCount = await prisma.competitor.count({ where: { clientId } });

    // 1) Subagentes independentes em paralelo
    const [strategy, seasonal, competitors] = await Promise.all([
      runStructuredTask({
        ...common,
        task: "STRATEGY",
        skillSlugs: ["marketing-strategist", "funnel-strategist"],
        userPrompt: `Você é o agente de ESTRATÉGIA. Defina o direcionamento estratégico do mês para este cliente.\n\n${configText}`,
        schema: strategySchema,
        mock: () => mockStrategy(plan.client.name, config),
      }),
      runStructuredTask({
        ...common,
        task: "TREND_RESEARCH",
        skillSlugs: ["trend-researcher"],
        userPrompt:
          `Você é o agente de DATAS E TENDÊNCIAS. Liste as datas comemorativas, sazonais e eventos de ${monthName(month, year)} relevantes para o segmento, a região e o público deste cliente. ` +
          `Inclua apenas datas dentro do mês, no formato AAAA-MM-DD, e explique a relevância de cada uma. Não invente eventos locais que você não conheça.\n\n${configText}`,
        schema: seasonalSchema,
        mock: () => mockSeasonal(year, month),
      }),
      competitorCount > 0
        ? runStructuredTask({
            ...common,
            task: "COMPETITOR_ANALYSIS",
            skillSlugs: ["competitor-analyst"],
            userPrompt: `Você é o agente de CONCORRENTES. Aponte oportunidades de conteúdo para ${monthName(month, year)} a partir dos concorrentes cadastrados, sem copiar.`,
            schema: competitorInsightsSchema,
            mock: () => ({ summary: "Simulado.", opportunities: [] }),
          })
        : Promise.resolve(null),
    ]);

    const events = seasonal.data.events.filter((e) => isDateInMonth(e.date, year, month));
    const briefing = [
      configText,
      `\n## Estratégia definida pelo agente de estratégia\n${JSON.stringify(strategy.data)}`,
      events.length ? `\n## Datas do mês\n${events.map((e) => `- ${e.date}: ${e.title} — ${e.relevance}`).join("\n")}` : "",
      competitors ? `\n## Oportunidades vindas dos concorrentes\n${JSON.stringify(competitors.data)}` : "",
    ].join("\n");

    // 2) Agente de conteúdo
    const contentPrompt =
      `Você é o agente de CONTEÚDO. Crie o calendário editorial completo do mês com exatamente ${config.frequency} pautas, ` +
      `respeitando formatos, funil, dias da semana, datas importantes e o histórico (não repita temas recentes). ` +
      `Equilibre conteúdos educativos, institucionais, comerciais, de autoridade e de relacionamento.\n\n${briefing}`;
    const mockItemsFn = () => ({ items: mockItems(plan.client.name, config, year, month) });
    let content = await runStructuredTask({
      ...common, task: "PLAN_GENERATION", skillSlugs: ["content-strategist"], userPrompt: contentPrompt, schema: planItemsSchema, mock: mockItemsFn, maxTokens: 32000,
    });
    let items = normalizeItems(content.data.items, config, year, month);

    // 3) Agente de revisão
    const reviewPrompt = (list: PlanItem[]) =>
      `Você é o agente de REVISÃO. Avalie o planejamento abaixo: repetição com o histórico, equilíbrio do funil e dos tipos de conteúdo, ` +
      `aderência ao tom de voz, palavras proibidas, clareza dos ganchos e CTAs. Marque como "blocking" apenas o que impede a aprovação.\n\n` +
      `${configText}\n\n## Pautas\n${JSON.stringify(list.map((it, i) => ({ i, ...it })))}`;
    let review = await runStructuredTask({
      ...common, task: "REVIEW", skillSlugs: ["content-reviewer"], userPrompt: reviewPrompt(items), schema: reviewSchema,
      mock: () => ({ approved: true, score: 8, summary: "Planejamento equilibrado (revisão simulada).", issues: [] }),
    });

    // 4) Uma rodada de ajuste se a revisão encontrou problemas bloqueantes
    let revised = false;
    const blocking = review.data.issues.filter((i) => i.severity === "blocking");
    if (!review.data.approved && blocking.length) {
      content = await runStructuredTask({
        ...common, task: "PLAN_GENERATION", skillSlugs: ["content-strategist"],
        userPrompt: `${contentPrompt}\n\n## Versão anterior\n${JSON.stringify(items)}\n\n## Problemas apontados pela revisão (corrija todos)\n${blocking.map((b) => `- pauta ${b.itemIndex}: ${b.problem} → ${b.fix}`).join("\n")}`,
        schema: planItemsSchema, mock: mockItemsFn, maxTokens: 32000,
      });
      items = normalizeItems(content.data.items, config, year, month);
      review = await runStructuredTask({
        ...common, task: "REVIEW", skillSlugs: ["content-reviewer"], userPrompt: reviewPrompt(items), schema: reviewSchema,
        mock: () => ({ approved: true, score: 8, summary: "Ajustado (simulado).", issues: [] }),
      });
      revised = true;
    }

    // 5) Grava o resultado (substitui as pautas ainda não aprovadas deste planejamento)
    await prisma.$transaction(async (tx) => {
      await tx.content.deleteMany({ where: { planId, status: "IDEA" } });
      await tx.calendarEvent.deleteMany({ where: { planId } });
      for (const [i, it] of items.entries()) {
        await createPlanContent(tx, { clientId, planId, createdById: actor.userId, item: it, position: i, aiRunId: content.runId, changeNote: "Gerado pela IA" });
      }
      if (events.length) {
        await tx.calendarEvent.createMany({
          data: events.map((e) => ({ planId, date: new Date(`${e.date}T12:00:00Z`), title: e.title, kind: e.kind, relevance: e.relevance })),
        });
      }
      const strategyJson = {
        ...strategy.data,
        competitorInsights: competitors?.data ?? null,
        review: review.data,
        generatedAt: new Date().toISOString(),
        mocked: content.mocked,
      };
      await tx.contentPlan.update({ where: { id: planId }, data: { status: "IN_REVIEW", strategy: strategyJson as Prisma.InputJsonValue } });
    });

    await prisma.aiRun.update({ where: { id: orchestration.id }, data: { status: "SUCCESS", durationMs: Date.now() - orchestration.createdAt.getTime() } });
    await prisma.auditLog.create({
      data: { agencyId: actor.agencyId, userId: actor.userId, clientId, action: "plan.generate", entity: "ContentPlan", entityId: planId, data: { items: items.length, revised, score: review.data.score } },
    });
    return { items: items.length, reviewScore: review.data.score, revised, orchestrationRunId: orchestration.id };
  } catch (e) {
    await prisma.aiRun.update({ where: { id: orchestration.id }, data: { status: "ERROR", error: e instanceof Error ? e.message : String(e) } });
    // Volta ao status anterior (com pautas = em revisão) e guarda o motivo para mostrar na tela
    const hasItems = await prisma.content.count({ where: { planId, status: "IDEA" } });
    await prisma.contentPlan.update({
      where: { id: planId },
      data: { status: hasItems ? "IN_REVIEW" : "DRAFT", generationError: (e instanceof Error ? e.message : String(e)).slice(0, 500) },
    });
    throw e;
  }
}

/** Cria um conteúdo de planejamento (status IDEA) com a versão 1 do corpo. */
export async function createPlanContent(
  tx: Prisma.TransactionClient,
  p: { clientId: string; planId: string; createdById: string; item: PlanItem; position: number; aiRunId?: string; changeNote: string },
) {
  const { item } = p;
  const content = await tx.content.create({
    data: {
      clientId: p.clientId,
      planId: p.planId,
      title: item.title,
      theme: item.theme,
      plannedDate: new Date(`${item.date}T12:00:00Z`),
      format: item.format as ContentFormat,
      objective: item.objective,
      funnelStage: item.funnelStage as FunnelStage,
      contentType: item.contentType,
      status: "IDEA",
      position: p.position,
      createdById: p.createdById,
    },
  });
  const version = await tx.contentVersion.create({
    data: {
      contentId: content.id,
      number: 1,
      body: itemBody(item),
      source: p.aiRunId ? "AI" : "HUMAN",
      aiRunId: p.aiRunId,
      createdById: p.createdById,
      changeNote: p.changeNote,
    },
  });
  await tx.content.update({ where: { id: content.id }, data: { currentVersionId: version.id } });
  return content;
}

export function itemBody(item: PlanItem): Prisma.InputJsonValue {
  return {
    audience: item.audience,
    hook: item.hook,
    approach: item.approach,
    centralMessage: item.centralMessage,
    cta: item.cta,
    rationale: item.rationale,
    outline: item.outline,
  };
}
