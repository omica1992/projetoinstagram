import { z } from "zod";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { prisma, type Prisma } from "@mibia/db";
import {
  assertCan, assertClientAccess, clientProfileSchema, clientScope, computeAlerts, computeIndicators, DEFAULT_ALERT_OPTIONS,
  loadClientSnapshots, sortAlerts, type ActorContext, type Permission,
} from "@mibia/core";
import { FORMATS, isDateInMonth, MONTH_LABELS, planConfigSchema } from "@mibia/core/planning";
import {
  applyItemChanges, approvePlan, buildClientContext, CONTEXT_BLOCKS, contentToItem, createPlanContent, normalizeItems,
  planItemSchema, renderSkillInstructions, VISION_MIME_TYPES,
} from "@mibia/ai";
import { getStorage } from "@mibia/storage";

/**
 * Ferramentas do conector MCP. O Claude (claude.ai / Desktop) faz o raciocínio e a escrita;
 * estas ferramentas só leem e gravam no sistema, sempre com as permissões do dono do token.
 * Toda escrita gera AuditLog com origem "claude".
 */

const ok = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
const fail = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true });

class ToolError extends Error {}

function wrap<A>(fn: (args: A) => Promise<CallToolResult>) {
  return async (args: A): Promise<CallToolResult> => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ToolError || (e instanceof Error && ["ForbiddenError", "WorkflowError"].includes(e.name))) return fail(e.message);
      if (e instanceof z.ZodError) return fail("Dados inválidos: " + e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      if (e instanceof Error && /^(Planejamento|Pauta|Este planejamento|Aguarde|Só é possível)/.test(e.message)) return fail(e.message);
      console.error("[mcp] erro na ferramenta:", e);
      return fail("Erro interno ao executar a ferramenta.");
    }
  };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export const SERVER_INSTRUCTIONS = `Você está conectado à plataforma de marketing da Mibia Digital, que administra vários clientes.
Como trabalhar:
1. Antes de criar qualquer conteúdo para um cliente, chame obter_contexto_cliente (base de conhecimento, identidade, preferências, histórico, documentos). Nunca misture informações de clientes diferentes.
2. Para cada tipo de tarefa, carregue as Skills adequadas com obter_skill e siga a metodologia, os critérios de qualidade e as restrições delas. Ex.: planejamento mensal → marketing-strategist, funnel-strategist, trend-researcher, content-strategist e, ao final, content-reviewer.
3. Use somente informações do contexto do cliente; não invente preços, depoimentos ou ofertas. Respeite as palavras proibidas.
4. Grave o resultado na plataforma (salvar_planejamento, atualizar_pauta etc.) e diga ao usuário o que foi gravado.
5. Aprovar planejamento envia as pautas para a produção: só faça isso quando o usuário pedir explicitamente.
6. Quando o usuário rejeitar algo e disser o motivo, registre com registrar_preferencia para melhorar as próximas criações.`;

export function registerTools(server: McpServer, actor: ActorContext) {
  const can = (p: Permission) => assertCan(actor.role, p);
  const audit = (action: string, entity: string, entityId?: string, clientId?: string, data: Prisma.InputJsonValue = {}) =>
    prisma.auditLog.create({ data: { agencyId: actor.agencyId, userId: actor.userId, clientId, action, entity, entityId, data: { origem: "claude", ...(data as object) } } });

  async function ownedClient(clientId: string) {
    const client = await prisma.client.findUnique({ where: { id: clientId } });
    assertClientAccess(actor, client);
    return client;
  }
  async function ownedPlan(planId: string) {
    const plan = await prisma.contentPlan.findUnique({ where: { id: planId }, include: { client: true } });
    assertClientAccess(actor, plan?.client);
    return plan!;
  }

  // ─────────────── Leitura ───────────────

  server.registerTool(
    "listar_clientes",
    { title: "Listar clientes", description: "Lista os clientes ativos que o usuário pode acessar, com ids, segmento e frequência contratada.", inputSchema: {}, annotations: READ_ONLY },
    wrap(async () => {
      can("client.read");
      const clients = await prisma.client.findMany({ where: { ...clientScope(actor), status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, segment: true, contractedPostsPerMonth: true } });
      return ok(clients);
    }),
  );

  server.registerTool(
    "obter_contexto_cliente",
    {
      title: "Obter contexto do cliente",
      description: "Base de conhecimento completa de um cliente: perfil, tom de voz, palavras proibidas, identidade visual, preferências aprendidas, histórico dos últimos 3 meses, planejamentos, referências, banco de imagens, documentos e concorrentes. Chame antes de criar qualquer conteúdo.",
      inputSchema: { cliente_id: z.string(), blocos: z.array(z.enum(CONTEXT_BLOCKS)).optional().describe("Omitir para trazer tudo") },
      annotations: READ_ONLY,
    },
    wrap(async ({ cliente_id, blocos }) => {
      can("client.read");
      return ok(await buildClientContext(actor, cliente_id, blocos ?? CONTEXT_BLOCKS));
    }),
  );

  server.registerTool(
    "listar_skills",
    { title: "Listar Skills", description: "Lista as Skills ativas (especialistas de marketing) com a finalidade de cada uma.", inputSchema: {}, annotations: READ_ONLY },
    wrap(async () => {
      const skills = await prisma.skill.findMany({ where: { agencyId: actor.agencyId, active: true }, include: { activeVersion: true }, orderBy: { name: "asc" } });
      return ok(skills.map((s) => ({ slug: s.slug, nome: s.name, grupo: s.group, finalidade: s.activeVersion?.description })));
    }),
  );

  server.registerTool(
    "obter_skill",
    { title: "Carregar Skill", description: "Carrega as instruções completas de uma Skill (metodologia, critérios de qualidade, restrições, formato de saída e exemplos). Siga-as ao executar a tarefa.", inputSchema: { slug: z.string() }, annotations: READ_ONLY },
    wrap(async ({ slug }) => {
      const skill = await prisma.skill.findUnique({ where: { agencyId_slug: { agencyId: actor.agencyId, slug } }, include: { activeVersion: true } });
      if (!skill?.active || !skill.activeVersion) throw new ToolError(`Skill "${slug}" não encontrada ou desativada. Use listar_skills.`);
      const v = skill.activeVersion;
      await prisma.auditLog.create({ data: { agencyId: actor.agencyId, userId: actor.userId, action: "mcp.skill.load", entity: "SkillVersion", entityId: v.id, data: { origem: "claude", slug } } });
      return ok(renderSkillInstructions({
        name: skill.name, description: v.description, expertise: v.expertise, methodology: v.methodology, qualityCriteria: v.qualityCriteria,
        constraints: v.constraints, outputFormat: v.outputFormat, examples: typeof v.examples === "string" ? v.examples : "",
      }));
    }),
  );

  server.registerTool(
    "painel_operacao",
    { title: "Painel da operação", description: "Indicadores e alertas de todos os clientes: atrasados, aguardando aprovação, sem planejamento, abaixo da frequência contratada. Use para 'quais clientes precisam de atenção hoje?'.", inputSchema: {}, annotations: READ_ONLY },
    wrap(async () => {
      can("content.read");
      const now = new Date();
      const snaps = await loadClientSnapshots(clientScope(actor));
      const alerts = sortAlerts(snaps.flatMap((s) => computeAlerts(s, { now, ...DEFAULT_ALERT_OPTIONS })));
      return ok({ indicadores: computeIndicators(snaps, now), alertas: alerts.map((a) => ({ cliente_id: a.clientId, gravidade: a.severity, mensagem: a.message })) });
    }),
  );

  // ─────────────── Base de conhecimento ───────────────

  server.registerTool(
    "atualizar_base_conhecimento",
    {
      title: "Atualizar base de conhecimento",
      description: "Atualiza campos do perfil do cliente (ex.: depois de ler documentos ou conversar com o usuário). Só os campos enviados mudam. Listas (palavras) substituem a lista inteira.",
      inputSchema: {
        cliente_id: z.string(),
        campos: z.object({
          businessDescription: z.string().optional(), productsServices: z.string().optional(), differentiators: z.string().optional(), region: z.string().optional(),
          website: z.string().optional(), marketingGoals: z.string().optional(), positioning: z.string().optional(), targetAudience: z.string().optional(),
          toneOfVoice: z.string().optional(), language: z.string().optional(), recommendedWords: z.array(z.string()).optional(), forbiddenWords: z.array(z.string()).optional(),
          communicationRestrictions: z.string().optional(), objections: z.string().optional(), currentOffers: z.string().optional(), mainCompetitors: z.string().optional(),
        }),
      },
      annotations: WRITE,
    },
    wrap(async ({ cliente_id, campos }) => {
      can("knowledge.write");
      await ownedClient(cliente_id);
      const { recommendedWords, forbiddenWords, ...text } = campos;
      const known = Object.keys(clientProfileSchema.shape);
      const data = Object.fromEntries(Object.entries(text).filter(([k, v]) => known.includes(k) && v !== undefined));
      const lists = { ...(recommendedWords ? { recommendedWords } : {}), ...(forbiddenWords ? { forbiddenWords } : {}) };
      await prisma.clientProfile.upsert({ where: { clientId: cliente_id }, create: { clientId: cliente_id, ...data, ...lists }, update: { ...data, ...lists } });
      await audit("client.knowledge.update", "ClientProfile", cliente_id, cliente_id, { campos: Object.keys(campos) });
      return ok(`Atualizado: ${Object.keys(campos).join(", ")}.`);
    }),
  );

  server.registerTool(
    "registrar_preferencia",
    { title: "Registrar preferência do cliente", description: "Grava uma preferência aprendida (ex.: motivo de rejeição) para que as próximas criações a respeitem.", inputSchema: { cliente_id: z.string(), categoria: z.string().describe("tom, linguagem, visual, temas, formato…"), preferencia: z.string() }, annotations: WRITE },
    wrap(async ({ cliente_id, categoria, preferencia }) => {
      can("content.write");
      await ownedClient(cliente_id);
      const pref = await prisma.clientPreference.create({ data: { clientId: cliente_id, category: categoria, statement: preferencia, source: "CLAUDE" } });
      await audit("client.preference.create", "ClientPreference", pref.id, cliente_id, { categoria, preferencia });
      return ok("Preferência registrada.");
    }),
  );

  // ─────────────── Planejamento ───────────────

  server.registerTool(
    "listar_planejamentos",
    { title: "Listar planejamentos", description: "Planejamentos mensais (de um cliente ou de todos), com status e quantidade de pautas.", inputSchema: { cliente_id: z.string().optional() }, annotations: READ_ONLY },
    wrap(async ({ cliente_id }) => {
      can("plan.read");
      const plans = await prisma.contentPlan.findMany({
        where: { client: clientScope(actor), ...(cliente_id ? { clientId: cliente_id } : {}) },
        orderBy: [{ year: "desc" }, { month: "desc" }], take: 50,
        include: { client: { select: { name: true } }, _count: { select: { contents: { where: { status: { not: "ARCHIVED" } } } } } },
      });
      return ok(plans.map((p) => ({ id: p.id, cliente: p.client.name, cliente_id: p.clientId, mes: `${MONTH_LABELS[p.month - 1]} ${p.year}`, status: p.status, pautas: p._count.contents })));
    }),
  );

  server.registerTool(
    "obter_planejamento",
    { title: "Obter planejamento", description: "Configuração (frequência, formatos, funil, objetivos, dias, temas, campanhas, restrições), estratégia, datas e todas as pautas com ids.", inputSchema: { planejamento_id: z.string() }, annotations: READ_ONLY },
    wrap(async ({ planejamento_id }) => {
      can("plan.read");
      const plan = await prisma.contentPlan.findUnique({
        where: { id: planejamento_id },
        include: { client: true, calendarEvents: true, contents: { where: { status: { not: "ARCHIVED" } }, include: { currentVersion: true }, orderBy: { plannedDate: "asc" } } },
      });
      assertClientAccess(actor, plan?.client);
      return ok({
        id: plan!.id, cliente_id: plan!.clientId, cliente: plan!.client.name, ano: plan!.year, mes: plan!.month, status: plan!.status,
        configuracao: plan!.config, estrategia: plan!.strategy,
        datas: plan!.calendarEvents.map((e) => ({ data: e.date.toISOString().slice(0, 10), titulo: e.title })),
        pautas: plan!.contents.map((c) => ({ ...contentToItem(c), status: c.status })),
      });
    }),
  );

  server.registerTool(
    "criar_planejamento",
    {
      title: "Criar planejamento",
      description: "Cria um planejamento mensal vazio com a configuração da seção 5.2. Depois, gere as pautas e grave com salvar_planejamento.",
      inputSchema: {
        cliente_id: z.string(), ano: z.number().int(), mes: z.number().int().min(1).max(12),
        configuracao: z.object({
          frequency: z.number().int(), formats: z.array(z.enum(FORMATS)), funnel: z.object({ top: z.number(), middle: z.number(), bottom: z.number() }),
          objectives: z.array(z.enum(["ALCANCE", "AUTORIDADE", "ENGAJAMENTO", "CONVERSAO"])), weekdays: z.array(z.number().int()).describe("0=domingo"),
          audience: z.string().optional(), themes: z.string().optional(), campaigns: z.string().optional(), toneOfVoice: z.string().optional(),
          cta: z.string().optional(), restrictions: z.string().optional(), notes: z.string().optional(),
        }),
      },
      annotations: WRITE,
    },
    wrap(async ({ cliente_id, ano, mes, configuracao }) => {
      can("plan.write");
      await ownedClient(cliente_id);
      const config = planConfigSchema.parse(configuracao);
      const existing = await prisma.contentPlan.findUnique({ where: { clientId_year_month: { clientId: cliente_id, year: ano, month: mes } } });
      if (existing) throw new ToolError(`Já existe planejamento deste cliente para ${mes}/${ano} (id ${existing.id}). Use obter_planejamento.`);
      const plan = await prisma.contentPlan.create({ data: { clientId: cliente_id, year: ano, month: mes, config } });
      await audit("plan.create", "ContentPlan", plan.id, cliente_id, { ano, mes });
      return ok({ planejamento_id: plan.id, mensagem: "Planejamento criado. Gere as pautas e grave com salvar_planejamento." });
    }),
  );

  server.registerTool(
    "salvar_planejamento",
    {
      title: "Salvar pautas do planejamento",
      description: "Grava o calendário completo (substitui as pautas ainda não aprovadas). O sistema corrige quantidade, formatos não permitidos e datas fora do mês. Status passa para 'Em revisão' para o usuário revisar e aprovar na plataforma.",
      inputSchema: {
        planejamento_id: z.string(),
        pautas: z.array(planItemSchema),
        estrategia: z.object({
          objetivos: z.array(z.string()).optional(), posicionamento: z.string().optional(), mensagens_chave: z.array(z.string()).optional(),
          pilares: z.array(z.string()).optional(), revisao: z.string().optional().describe("Resumo da autoavaliação feita com a Skill content-reviewer"),
        }).optional(),
        datas: z.array(z.object({ data: z.string(), titulo: z.string(), relevancia: z.string().optional() })).optional(),
      },
      annotations: { ...WRITE, destructiveHint: true },
    },
    wrap(async ({ planejamento_id, pautas, estrategia, datas }) => {
      can("plan.write");
      const plan = await ownedPlan(planejamento_id);
      if (plan.status === "APPROVED") throw new ToolError("Este planejamento já foi aprovado; as pautas estão na produção.");
      const config = planConfigSchema.parse(plan.config);
      const items = normalizeItems(pautas, config, plan.year, plan.month);
      const events = (datas ?? []).filter((d) => isDateInMonth(d.data, plan.year, plan.month));
      await prisma.$transaction(async (tx) => {
        await tx.content.deleteMany({ where: { planId: plan.id, status: "IDEA" } });
        await tx.calendarEvent.deleteMany({ where: { planId: plan.id } });
        for (const [i, it] of items.entries()) {
          await createPlanContent(tx, { clientId: plan.clientId, planId: plan.id, createdById: actor.userId, item: it, position: i, changeNote: "Criado pelo Claude (conector)" });
        }
        if (events.length) await tx.calendarEvent.createMany({ data: events.map((e) => ({ planId: plan.id, date: new Date(`${e.data}T12:00:00Z`), title: e.titulo, kind: "COMMEMORATIVE", relevance: e.relevancia })) });
        await tx.contentPlan.update({
          where: { id: plan.id },
          data: {
            status: "IN_REVIEW", generationError: null,
            strategy: estrategia ? ({
              objectives: (estrategia.objetivos ?? []).map((g) => ({ goal: g, metric: "", rationale: "" })),
              positioningFocus: estrategia.posicionamento, keyMessages: estrategia.mensagens_chave,
              pillars: (estrategia.pilares ?? []).map((p) => ({ name: p, description: "" })),
              review: estrategia.revisao ? { score: null, summary: estrategia.revisao, approved: true, issues: [] } : undefined,
              source: "claude",
            } as Prisma.InputJsonValue) : undefined,
          },
        });
      });
      await audit("plan.generate", "ContentPlan", plan.id, plan.clientId, { pautas: items.length, recebidas: pautas.length });
      const adjusted = pautas.length !== items.length ? ` (recebidas ${pautas.length}, ajustadas para a frequência de ${config.frequency})` : "";
      return ok(`${items.length} pautas gravadas${adjusted}. O planejamento está em revisão na plataforma.`);
    }),
  );

  const partialItem = planItemSchema.partial();
  server.registerTool(
    "atualizar_pauta",
    { title: "Atualizar pauta", description: "Altera só os campos enviados de uma pauta do planejamento; cria nova versão e preserva o resto.", inputSchema: { pauta_id: z.string(), alteracoes: partialItem, motivo: z.string().optional() }, annotations: WRITE },
    wrap(async ({ pauta_id, alteracoes, motivo }) => {
      can("plan.write");
      const content = await prisma.content.findUnique({ where: { id: pauta_id }, include: { currentVersion: true, plan: { include: { client: true } } } });
      if (!content?.plan) throw new ToolError("Pauta não encontrada.");
      assertClientAccess(actor, content.plan.client);
      if (content.status !== "IDEA") throw new ToolError("Esta pauta já está na produção; ajuste pelo card no Kanban.");
      await prisma.$transaction((tx) => applyItemChanges(tx, content, alteracoes, { userId: actor.userId, source: "AI", changeNote: `Claude: ${motivo ?? "ajuste"}`.slice(0, 200), year: content.plan!.year, month: content.plan!.month }));
      await audit("content.update", "Content", pauta_id, content.clientId, { campos: Object.keys(alteracoes), motivo });
      return ok("Pauta atualizada (nova versão criada).");
    }),
  );

  server.registerTool(
    "adicionar_pauta",
    { title: "Adicionar pauta", description: "Adiciona uma pauta completa a um planejamento em revisão.", inputSchema: { planejamento_id: z.string(), pauta: planItemSchema }, annotations: WRITE },
    wrap(async ({ planejamento_id, pauta }) => {
      can("plan.write");
      const plan = await ownedPlan(planejamento_id);
      if (plan.status === "APPROVED") throw new ToolError("Planejamento aprovado não recebe novas pautas.");
      const config = planConfigSchema.parse(plan.config);
      const [item] = normalizeItems([pauta], { ...config, frequency: 1 }, plan.year, plan.month);
      const c = await prisma.$transaction((tx) => createPlanContent(tx, { clientId: plan.clientId, planId: plan.id, createdById: actor.userId, item, position: 999, changeNote: "Adicionado pelo Claude" }));
      await audit("content.create", "Content", c.id, plan.clientId, { titulo: item.title });
      return ok({ pauta_id: c.id });
    }),
  );

  server.registerTool(
    "remover_pauta",
    { title: "Remover pauta", description: "Arquiva uma pauta do planejamento (não aprovada).", inputSchema: { pauta_id: z.string() }, annotations: { ...WRITE, destructiveHint: true } },
    wrap(async ({ pauta_id }) => {
      can("plan.write");
      const content = await prisma.content.findUnique({ where: { id: pauta_id }, include: { client: true } });
      assertClientAccess(actor, content?.client);
      if (content!.status !== "IDEA") throw new ToolError("Só pautas ainda no planejamento podem ser removidas.");
      await prisma.content.update({ where: { id: pauta_id }, data: { status: "ARCHIVED", archivedAt: new Date() } });
      await audit("content.archive", "Content", pauta_id, content!.clientId);
      return ok("Pauta removida.");
    }),
  );

  server.registerTool(
    "aprovar_planejamento",
    { title: "Aprovar planejamento", description: "Aprova o planejamento e envia todas as pautas para a produção (Kanban). Use somente quando o usuário pedir explicitamente.", inputSchema: { planejamento_id: z.string() }, annotations: { ...WRITE, destructiveHint: true } },
    wrap(async ({ planejamento_id }) => {
      await ownedPlan(planejamento_id);
      const r = await approvePlan(actor, planejamento_id);
      return ok(`Planejamento aprovado: ${r.sentToProduction} pautas enviadas para a produção.`);
    }),
  );

  // ─────────────── Imagens e documentos pendentes ───────────────

  server.registerTool(
    "listar_pendencias",
    { title: "Listar pendências de análise", description: "Imagens e documentos enviados que ainda não foram analisados (aguardando o Claude).", inputSchema: { cliente_id: z.string().optional() }, annotations: READ_ONLY },
    wrap(async ({ cliente_id }) => {
      can("client.read");
      const where = { client: clientScope(actor), ...(cliente_id ? { clientId: cliente_id } : {}), aiStatus: { in: ["PENDING", "ERROR"] } };
      const [imgs, docs] = await Promise.all([
        prisma.asset.findMany({ where, select: { id: true, title: true, kind: true, clientId: true }, take: 50 }),
        prisma.clientDocument.findMany({ where, select: { id: true, title: true, mimeType: true, clientId: true }, take: 50 }),
      ]);
      return ok({ imagens: imgs, documentos: docs });
    }),
  );

  server.registerTool(
    "ver_imagem",
    { title: "Ver imagem do banco", description: "Retorna a imagem para você analisar (descrição, pessoas, produtos, ambientes).", inputSchema: { imagem_id: z.string() }, annotations: READ_ONLY },
    wrap(async ({ imagem_id }) => {
      const asset = await prisma.asset.findUnique({ where: { id: imagem_id }, include: { client: true } });
      assertClientAccess(actor, asset?.client);
      if (!VISION_MIME_TYPES.includes(asset!.mimeType as (typeof VISION_MIME_TYPES)[number])) throw new ToolError("Formato de imagem não suportado para análise (use JPG, PNG, GIF ou WEBP).");
      if (asset!.sizeBytes > 5 * 1024 * 1024) throw new ToolError("Imagem acima de 5 MB; não é possível enviá-la para análise.");
      const bytes = await getStorage().get(asset!.fileKey);
      return { content: [{ type: "image", data: bytes.toString("base64"), mimeType: asset!.mimeType }, { type: "text", text: `Imagem "${asset!.title}" (id ${asset!.id}).` }] };
    }),
  );

  server.registerTool(
    "salvar_analise_imagem",
    { title: "Salvar análise da imagem", description: "Grava a descrição e as tags (pessoas, produtos, ambientes, palavras-chave) de uma imagem do banco.", inputSchema: { imagem_id: z.string(), descricao: z.string(), tags: z.array(z.string()) }, annotations: WRITE },
    wrap(async ({ imagem_id, descricao, tags }) => {
      can("asset.write");
      const asset = await prisma.asset.findUnique({ where: { id: imagem_id }, include: { client: true } });
      assertClientAccess(actor, asset?.client);
      const clean = Array.from(new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))).slice(0, 30);
      await prisma.asset.update({ where: { id: imagem_id }, data: { aiDescription: descricao, aiTags: clean, aiStatus: "DONE", aiError: null, aiTaggedAt: new Date() } });
      await audit("asset.tag", "Asset", imagem_id, asset!.clientId, { tags: clean.length });
      return ok("Análise da imagem salva.");
    }),
  );

  server.registerTool(
    "ler_documento",
    { title: "Ler documento", description: "Retorna o texto de um documento do cliente (PDF, DOCX ou texto) para você ler e resumir.", inputSchema: { documento_id: z.string() }, annotations: READ_ONLY },
    wrap(async ({ documento_id }) => {
      const doc = await prisma.clientDocument.findUnique({ where: { id: documento_id }, include: { client: true } });
      assertClientAccess(actor, doc?.client);
      let text = doc!.extractedText;
      if (!text) {
        const bytes = await getStorage().get(doc!.fileKey);
        if (doc!.mimeType === "application/pdf") {
          const pdf = await getDocumentProxy(new Uint8Array(bytes));
          text = (await extractText(pdf, { mergePages: true })).text as string;
        } else if (doc!.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
          text = (await mammoth.extractRawText({ buffer: bytes })).value;
        } else if (doc!.mimeType.startsWith("text/")) {
          text = bytes.toString("utf8");
        } else {
          throw new ToolError("Formato sem leitura de texto (planilhas e apresentações: peça ao usuário para enviar em PDF).");
        }
        text = text.slice(0, 400_000);
        await prisma.clientDocument.update({ where: { id: doc!.id }, data: { extractedText: text } });
      }
      return ok(`# ${doc!.title}\n\n${text || "(documento sem texto extraível — pode ser um PDF escaneado)"}`);
    }),
  );

  server.registerTool(
    "salvar_resumo_documento",
    { title: "Salvar resumo do documento", description: "Grava o resumo e os fatos-chave de um documento; eles passam a fazer parte do contexto do cliente.", inputSchema: { documento_id: z.string(), resumo: z.string(), fatos_chave: z.array(z.string()) }, annotations: WRITE },
    wrap(async ({ documento_id, resumo, fatos_chave }) => {
      can("knowledge.write");
      const doc = await prisma.clientDocument.findUnique({ where: { id: documento_id }, include: { client: true } });
      assertClientAccess(actor, doc?.client);
      await prisma.clientDocument.update({ where: { id: documento_id }, data: { summary: resumo, keyFacts: fatos_chave, aiStatus: "DONE", aiError: null } });
      await audit("document.summarize", "ClientDocument", documento_id, doc!.clientId);
      return ok("Resumo salvo no contexto do cliente.");
    }),
  );

  server.registerTool(
    "buscar_imagens",
    { title: "Buscar imagens do cliente", description: "Busca no banco de imagens do cliente por título, descrição ou tag. Use para sugerir imagens nas pautas.", inputSchema: { cliente_id: z.string(), busca: z.string() }, annotations: READ_ONLY },
    wrap(async ({ cliente_id, busca }) => {
      await ownedClient(cliente_id);
      const words = busca.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
      const assets = await prisma.asset.findMany({
        where: { clientId: cliente_id, kind: "IMAGE", AND: words.map((w) => ({ OR: [{ title: { contains: w, mode: "insensitive" as const } }, { aiDescription: { contains: w, mode: "insensitive" as const } }, { tags: { has: w } }, { aiTags: { has: w } }] })) },
        take: 20, orderBy: [{ favorite: "desc" }, { createdAt: "desc" }],
        select: { id: true, title: true, aiDescription: true, tags: true, aiTags: true, favorite: true },
      });
      return ok(assets);
    }),
  );
}

