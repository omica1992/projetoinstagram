import { prisma } from "@mibia/db";
import { assertClientAccess, type ActorContext } from "@mibia/core";
import type { ContextBlock } from "./skills";

/**
 * Montador de contexto do cliente (seção 11.1).
 * Lê SOMENTE dados do cliente informado, após verificar o acesso do ator (regra 2).
 * O texto é determinístico (mesma ordem, sem datas variáveis) para aproveitar o cache de prompt.
 */
export async function buildClientContext(
  actor: ActorContext,
  clientId: string,
  blocks: readonly ContextBlock[],
): Promise<string> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    include: { profile: true, brand: true },
  });
  assertClientAccess(actor, client);

  const want = new Set(blocks);
  const sections: string[] = [`# Cliente: ${client.name}`, `Segmento: ${client.segment ?? "não informado"}`];

  if (want.has("profile") && client.profile) {
    const p = client.profile;
    const field = (label: string, value: string | null | undefined) =>
      value ? `**${label}:** ${value}` : null;
    sections.push(
      "## Perfil e base de conhecimento",
      ...[
        field("Descrição do negócio", p.businessDescription),
        field("Produtos e serviços", p.productsServices),
        field("Diferenciais", p.differentiators),
        field("Região", p.region),
        field("Site", p.website),
        field("Objetivos de marketing", p.marketingGoals),
        field("Posicionamento", p.positioning),
        field("Público-alvo", p.targetAudience),
        field("Tom de voz", p.toneOfVoice),
        field("Linguagem", p.language),
        field("Palavras recomendadas", p.recommendedWords.join(", ")),
        field("Palavras/abordagens PROIBIDAS", p.forbiddenWords.join(", ")),
        field("Restrições de comunicação", p.communicationRestrictions),
        field("Objeções frequentes", p.objections),
        field("Ofertas e campanhas vigentes", p.currentOffers),
        field("Concorrentes", p.mainCompetitors),
      ].filter((l): l is string => l !== null),
    );
    const personas = Array.isArray(p.personas) ? p.personas : [];
    if (personas.length) sections.push(`**Personas:** ${JSON.stringify(personas)}`);
  }

  if (want.has("brand") && client.brand) {
    const b = client.brand;
    sections.push(
      "## Identidade visual",
      `Cores: ${JSON.stringify(b.colors)}`,
      `Fonte principal: ${b.primaryFont ?? "-"} · Fonte secundária: ${b.secondaryFont ?? "-"}`,
      b.graphicStyle ? `Estilo gráfico: ${b.graphicStyle}` : "",
      b.photographicStyle ? `Estilo fotográfico: ${b.photographicStyle}` : "",
      b.visualGuidelines ? `Diretrizes visuais: ${b.visualGuidelines}` : "",
    );
  }

  if (want.has("preferences")) {
    const prefs = await prisma.clientPreference.findMany({
      where: { clientId, active: true },
      orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
      take: 40,
    });
    if (prefs.length) {
      sections.push(
        "## Preferências aprendidas (feedbacks anteriores — siga sempre)",
        ...prefs.map((p) => `- [${p.category}] ${p.statement}`),
      );
    }
  }

  if (want.has("history")) {
    const since = new Date();
    since.setMonth(since.getMonth() - 3);
    since.setDate(1);
    since.setHours(0, 0, 0, 0);
    const history = await prisma.content.findMany({
      where: { clientId, plannedDate: { gte: since }, status: { not: "ARCHIVED" } },
      orderBy: { plannedDate: "asc" },
      select: { title: true, theme: true, format: true, funnelStage: true, plannedDate: true },
      take: 150,
    });
    if (history.length) {
      sections.push(
        "## Histórico de conteúdos (últimos 3 meses — evite repetir temas e ganchos)",
        ...history.map(
          (h) =>
            `- ${h.plannedDate?.toISOString().slice(0, 10) ?? "s/ data"} · ${h.format} · ${h.funnelStage ?? "-"} · ${h.title}${h.theme ? ` (${h.theme})` : ""}`,
        ),
      );
    }
  }

  if (want.has("plans")) {
    const plans = await prisma.contentPlan.findMany({
      where: { clientId },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 3,
      select: { year: true, month: true, status: true, strategy: true },
    });
    if (plans.length) {
      sections.push(
        "## Planejamentos anteriores",
        ...plans.map((p) => `- ${String(p.month).padStart(2, "0")}/${p.year} (${p.status}): ${p.strategy ? JSON.stringify(p.strategy) : "sem resumo"}`),
      );
    }
  }

  if (want.has("references")) {
    const refs = await prisma.reference.findMany({
      where: { clientId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    if (refs.length) {
      sections.push(
        "## Referências do cliente",
        ...refs.map(
          (r) =>
            `- [${r.type}] ${r.title}${r.theme ? ` · tema: ${r.theme}` : ""}${r.style ? ` · estilo: ${r.style}` : ""}${r.notes ? ` · obs: ${r.notes}` : ""}${r.aiAnalysis ? ` · análise: ${r.aiAnalysis}` : ""}`,
        ),
      );
    }
  }

  if (want.has("assets")) {
    const assets = await prisma.asset.findMany({
      where: { clientId, kind: { in: ["IMAGE", "LOGO", "TEMPLATE"] } },
      orderBy: [{ favorite: "desc" }, { createdAt: "desc" }],
      take: 30,
      select: { id: true, kind: true, title: true, tags: true, aiTags: true, aiDescription: true },
    });
    if (assets.length) {
      sections.push(
        "## Banco de imagens (use os ids para referenciar)",
        ...assets.map((a) => `- ${a.id} [${a.kind}] ${a.title} · tags: ${[...a.tags, ...a.aiTags].join(", ")}${a.aiDescription ? ` · ${a.aiDescription}` : ""}`),
      );
    }
  }

  if (want.has("documents")) {
    const docs = await prisma.clientDocument.findMany({
      where: { clientId },
      orderBy: { createdAt: "asc" },
      select: { title: true, summary: true, keyFacts: true, extractedText: true },
    });
    if (docs.length) {
      sections.push(
        "## Documentos institucionais",
        ...docs.map(
          (d) =>
            `### ${d.title}\n${d.summary ?? d.extractedText?.slice(0, 4000) ?? "(ainda não lido)"}` +
            (d.keyFacts.length ? `\nFatos-chave:\n${d.keyFacts.map((f) => `- ${f}`).join("\n")}` : ""),
        ),
      );
    }
  }

  if (want.has("competitors")) {
    const comps = await prisma.competitor.findMany({ where: { clientId }, select: { name: true, notes: true, aiAnalysis: true } });
    if (comps.length) {
      sections.push("## Concorrentes", ...comps.map((c) => `- ${c.name}${c.notes ? `: ${c.notes}` : ""}${c.aiAnalysis ? ` · análise: ${c.aiAnalysis}` : ""}`));
    }
  }

  if (want.has("trends")) {
    const trends = await prisma.trend.findMany({
      where: { clientId, status: "NEW" },
      orderBy: { relevance: "desc" },
      take: 10,
    });
    if (trends.length) {
      sections.push("## Tendências identificadas", ...trends.map((t) => `- (${t.relevance}) ${t.title}: ${t.description}${t.sourceUrl ? ` [${t.sourceUrl}]` : ""}`));
    }
  }

  return sections.filter(Boolean).join("\n");
}
