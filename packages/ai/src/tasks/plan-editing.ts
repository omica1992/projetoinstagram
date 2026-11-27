import { z } from "zod";
import { prisma, type ContentFormat, type FunnelStage, type Prisma } from "@mibia/db";
import {
  assertCan, assertClientAccess, CONTENT_TYPES, FORMATS, FUNNEL_STAGES, isDateInMonth, OBJECTIVES, planConfigSchema, type ActorContext,
} from "@mibia/core";
import { runStructuredTask } from "../llm";
import { createPlanContent, describeConfig, itemBody, planItemSchema, type PlanItem } from "./planning";

/** Campos de uma pauta que podem ser regenerados individualmente (seção 5.5). */
export const EDITABLE_FIELDS = [
  "title", "theme", "hook", "approach", "centralMessage", "cta", "rationale", "audience", "outline",
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

export const FIELD_LABELS: Record<EditableField, string> = {
  title: "Título interno", theme: "Tema", hook: "Gancho principal", approach: "Abordagem criativa", centralMessage: "Mensagem central",
  cta: "CTA", rationale: "Justificativa estratégica", audience: "Público-alvo", outline: "Estrutura",
};

const partialItemSchema = z.object({
  title: z.string().optional(),
  theme: z.string().optional(),
  date: z.string().optional(),
  format: z.enum(FORMATS).optional(),
  objective: z.enum(OBJECTIVES).optional(),
  funnelStage: z.enum(FUNNEL_STAGES).optional(),
  contentType: z.enum(CONTENT_TYPES).optional(),
  audience: z.string().optional(),
  hook: z.string().optional(),
  approach: z.string().optional(),
  centralMessage: z.string().optional(),
  cta: z.string().optional(),
  rationale: z.string().optional(),
  outline: z.array(z.string()).optional(),
});
type PartialItem = z.infer<typeof partialItemSchema>;

type ContentWithVersion = Prisma.ContentGetPayload<{ include: { currentVersion: true } }>;

/** Converte o conteúdo do banco de volta para o formato de pauta. */
export function contentToItem(c: ContentWithVersion): PlanItem & { id: string } {
  const b = (c.currentVersion?.body ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  return {
    id: c.id,
    title: c.title,
    theme: c.theme ?? "",
    date: c.plannedDate ? c.plannedDate.toISOString().slice(0, 10) : "",
    format: c.format,
    objective: (c.objective ?? "ALCANCE") as PlanItem["objective"],
    funnelStage: (c.funnelStage ?? "TOP") as PlanItem["funnelStage"],
    contentType: (c.contentType ?? "EDUCATIVO") as PlanItem["contentType"],
    audience: str("audience"),
    hook: str("hook"),
    approach: str("approach"),
    centralMessage: str("centralMessage"),
    cta: str("cta"),
    rationale: str("rationale"),
    outline: Array.isArray(b.outline) ? (b.outline as string[]) : [],
  };
}

/**
 * Aplica mudanças numa pauta criando uma nova versão (nada é sobrescrito).
 * Campos de cabeçalho (data, formato, funil…) ficam no Content; o restante no corpo da versão.
 */
export async function applyItemChanges(
  tx: Prisma.TransactionClient,
  content: ContentWithVersion,
  changes: PartialItem,
  meta: { userId: string; source: "AI" | "HUMAN"; aiRunId?: string; changeNote: string; year: number; month: number },
) {
  const current = contentToItem(content);
  const next: PlanItem = { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined && v !== "")) };
  if (!isDateInMonth(next.date, meta.year, meta.month)) next.date = current.date;
  await tx.content.update({
    where: { id: content.id },
    data: {
      title: next.title,
      theme: next.theme,
      plannedDate: next.date ? new Date(`${next.date}T12:00:00Z`) : null,
      format: next.format as ContentFormat,
      objective: next.objective,
      funnelStage: next.funnelStage as FunnelStage,
      contentType: next.contentType,
    },
  });
  const last = await tx.contentVersion.findFirst({ where: { contentId: content.id }, orderBy: { number: "desc" } });
  const version = await tx.contentVersion.create({
    data: {
      contentId: content.id,
      number: (last?.number ?? 0) + 1,
      body: itemBody(next),
      source: meta.source,
      aiRunId: meta.aiRunId,
      createdById: meta.userId,
      changeNote: meta.changeNote,
    },
  });
  await tx.content.update({ where: { id: content.id }, data: { currentVersionId: version.id } });
  return next;
}

async function loadPlanForEdit(actor: ActorContext, planId: string) {
  assertCan(actor.role, "plan.write");
  const plan = await prisma.contentPlan.findUnique({
    where: { id: planId },
    include: { client: true, contents: { where: { status: { not: "ARCHIVED" } }, include: { currentVersion: true }, orderBy: [{ plannedDate: "asc" }, { position: "asc" }] } },
  });
  if (!plan) throw new Error("Planejamento não encontrado.");
  assertClientAccess(actor, plan.client);
  if (plan.status === "APPROVED") throw new Error("Este planejamento já foi aprovado; as pautas estão na produção.");
  if (plan.status === "GENERATING") throw new Error("Aguarde o fim da geração.");
  return plan;
}

// ─────────────── Regenerar só os campos escolhidos ───────────────

export async function regenerateFields(actor: ActorContext, contentId: string, fields: EditableField[], instruction: string) {
  assertCan(actor.role, "ai.use");
  if (!fields.length) throw new Error("Escolha ao menos um campo para regenerar.");
  const content = await prisma.content.findUnique({ where: { id: contentId }, include: { currentVersion: true } });
  if (!content?.planId) throw new Error("Pauta não encontrada.");
  const plan = await loadPlanForEdit(actor, content.planId);
  const config = planConfigSchema.parse(plan.config);
  const item = contentToItem(content);

  const shape = Object.fromEntries(fields.map((f) => [f, f === "outline" ? z.array(z.string()) : z.string()]));
  const schema = z.object(shape) as z.ZodType<Partial<Record<EditableField, string | string[]>>>;

  const result = await runStructuredTask({
    actor,
    clientId: plan.clientId,
    task: "COPY_GENERATION",
    skillSlugs: ["content-strategist", "copywriter"],
    userPrompt:
      `Reescreva APENAS estes campos da pauta: ${fields.map((f) => FIELD_LABELS[f]).join(", ")}. Mantenha coerência com os demais campos, que não mudam.\n` +
      (instruction ? `Orientação do usuário: ${instruction}\n` : "") +
      `\n${describeConfig(config, plan.year, plan.month)}\n\n## Pauta atual\n${JSON.stringify(item)}`,
    schema,
    mock: () => Object.fromEntries(fields.map((f) => [f, f === "outline" ? [...item.outline, "Novo bloco (simulado)"] : `${item[f]} (regenerado${instruction ? `: ${instruction}` : ""})`])),
  });

  await prisma.$transaction((tx) =>
    applyItemChanges(tx, content, result.data as PartialItem, {
      userId: actor.userId, source: "AI", aiRunId: result.runId, changeNote: `IA regenerou: ${fields.map((f) => FIELD_LABELS[f]).join(", ")}`, year: plan.year, month: plan.month,
    }),
  );
  await prisma.auditLog.create({
    data: { agencyId: actor.agencyId, userId: actor.userId, clientId: plan.clientId, action: "content.regenerate", entity: "Content", entityId: contentId, data: { fields, instruction } },
  });
  return result;
}

// ─────────────── Chat do planejamento ───────────────

export const chatOperationsSchema = z.object({
  reply: z.string().describe("Resposta curta ao usuário explicando o que foi feito"),
  operations: z.array(
    z.object({
      action: z.enum(["UPDATE", "ADD", "REMOVE"]),
      contentId: z.string().optional().describe("Obrigatório em UPDATE e REMOVE: o id da pauta"),
      changes: partialItemSchema.optional().describe("Em UPDATE: só os campos que mudam"),
      newItem: planItemSchema.optional().describe("Em ADD: a pauta completa"),
    }),
  ),
});

export async function planChat(actor: ActorContext, planId: string, message: string) {
  assertCan(actor.role, "ai.use");
  const text = message.trim();
  if (!text) throw new Error("Escreva uma mensagem.");
  const plan = await loadPlanForEdit(actor, planId);
  const config = planConfigSchema.parse(plan.config);
  const items = plan.contents.filter((c) => c.status === "IDEA").map(contentToItem);

  let thread = await prisma.chatThread.findFirst({ where: { planId, userId: actor.userId } });
  thread ??= await prisma.chatThread.create({
    data: { userId: actor.userId, clientId: plan.clientId, planId, title: `Planejamento ${String(plan.month).padStart(2, "0")}/${plan.year}` },
  });
  const history = await prisma.chatMessage.findMany({ where: { threadId: thread.id }, orderBy: { createdAt: "asc" }, take: 20 });
  await prisma.chatMessage.create({ data: { threadId: thread.id, role: "user", content: { text } } });

  const result = await runStructuredTask({
    actor,
    clientId: plan.clientId,
    task: "CHAT",
    skillSlugs: ["content-strategist", "funnel-strategist", "copywriter"],
    userPrompt:
      `Você é o assistente do planejamento editorial. O usuário pede alterações no planejamento abaixo. ` +
      `Responda com as operações necessárias (UPDATE só com os campos que mudam, ADD com pauta completa, REMOVE pelo id). ` +
      `Não altere o que não foi pedido. Se o pedido for só uma pergunta, responda sem operações.\n\n` +
      `${describeConfig(config, plan.year, plan.month)}\n\n## Pautas atuais (use os ids)\n${JSON.stringify(items)}\n\n` +
      (history.length ? `## Conversa anterior\n${history.map((h) => `${h.role}: ${(h.content as { text?: string }).text ?? ""}`).join("\n")}\n\n` : "") +
      `## Pedido\n${text}`,
    schema: chatOperationsSchema,
    mock: () => mockChat(text, items),
  });

  // O backend valida cada operação: só pautas deste planejamento, ainda em ideia
  const byId = new Map(plan.contents.filter((c) => c.status === "IDEA").map((c) => [c.id, c]));
  const applied: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const op of result.data.operations) {
      if (op.action === "UPDATE" && op.contentId && op.changes && byId.has(op.contentId)) {
        await applyItemChanges(tx, byId.get(op.contentId)!, op.changes, { userId: actor.userId, source: "AI", aiRunId: result.runId, changeNote: `Chat: ${text.slice(0, 120)}`, year: plan.year, month: plan.month });
        applied.push(`atualizou "${byId.get(op.contentId)!.title}"`);
      } else if (op.action === "REMOVE" && op.contentId && byId.has(op.contentId)) {
        await tx.content.update({ where: { id: op.contentId }, data: { status: "ARCHIVED", archivedAt: new Date() } });
        applied.push(`removeu "${byId.get(op.contentId)!.title}"`);
      } else if (op.action === "ADD" && op.newItem) {
        const item = { ...op.newItem, format: config.formats.includes(op.newItem.format) ? op.newItem.format : config.formats[0] };
        if (!isDateInMonth(item.date, plan.year, plan.month)) item.date = `${plan.year}-${String(plan.month).padStart(2, "0")}-01`;
        await createPlanContent(tx, { clientId: plan.clientId, planId, createdById: actor.userId, item, position: 999, aiRunId: result.runId, changeNote: `Chat: ${text.slice(0, 120)}` });
        applied.push(`adicionou "${item.title}"`);
      }
    }
  });

  const reply = result.data.reply + (applied.length ? `\n\nAlterações aplicadas: ${applied.join("; ")}.` : "");
  await prisma.chatMessage.create({ data: { threadId: thread.id, role: "assistant", content: { text: reply, applied }, aiRunId: result.runId } });
  await prisma.auditLog.create({
    data: { agencyId: actor.agencyId, userId: actor.userId, clientId: plan.clientId, action: "plan.chat", entity: "ContentPlan", entityId: planId, data: { message: text, applied } },
  });
  return { reply, applied };
}

/** Respostas simuladas para os comandos mais comuns da seção 5.5. */
function mockChat(text: string, items: (PlanItem & { id: string })[]): z.infer<typeof chatOperationsSchema> {
  const t = text.toLowerCase();
  const first = items[0];
  if (first && /carrossel/.test(t)) {
    const target = items.find((i) => i.format !== "CAROUSEL") ?? first;
    return { reply: "Transformei a primeira pauta que não era carrossel em carrossel (simulado).", operations: [{ action: "UPDATE", contentId: target.id, changes: { format: "CAROUSEL", outline: ["Capa", "Ponto 1", "Ponto 2", "Ponto 3", "CTA"] } }] };
  }
  if (first && /comercial|venda|vender/.test(t)) {
    return { reply: "Deixei a abordagem da primeira pauta mais comercial (simulado).", operations: [{ action: "UPDATE", contentId: first.id, changes: { approach: "Abordagem mais comercial, com oferta clara (simulado).", cta: "Peça já pelo direct", funnelStage: "BOTTOM", contentType: "COMERCIAL" } }] };
  }
  if (/mais ideias|ideia|adicione|acrescente|nova pauta/.test(t)) {
    const date = first?.date ?? new Date().toISOString().slice(0, 10);
    return {
      reply: "Adicionei uma nova pauta (simulado).",
      operations: [{ action: "ADD", newItem: { ...(first ?? ({} as PlanItem)), title: "Nova pauta sugerida (simulado)", theme: "Pergunta da audiência", date, format: first?.format ?? "FEED", objective: "ENGAJAMENTO", funnelStage: "TOP", contentType: "RELACIONAMENTO", audience: first?.audience ?? "", hook: "Qual sua maior dúvida sobre isso?", approach: "Caixa de perguntas", centralMessage: "Estamos aqui para ajudar", cta: "Comente sua dúvida", rationale: "Aumenta engajamento (simulado).", outline: ["Pergunta", "Resposta"] } }],
    };
  }
  if (first && /remov|exclu|tire/.test(t)) {
    const last = items[items.length - 1];
    return { reply: "Removi a última pauta (simulado).", operations: [{ action: "REMOVE", contentId: last.id }] };
  }
  return { reply: `Entendi: "${text}". No modo simulado eu só respondo a pedidos de carrossel, abordagem comercial, novas ideias e remoção.`, operations: [] };
}

// ─────────────── Aprovação → produção ───────────────

/** Aprova o planejamento: as pautas viram cards na coluna Copy do Kanban (seção 6). */
export async function approvePlan(actor: ActorContext, planId: string) {
  assertCan(actor.role, "plan.approve");
  const plan = await prisma.contentPlan.findUnique({ where: { id: planId }, include: { client: true } });
  if (!plan) throw new Error("Planejamento não encontrado.");
  assertClientAccess(actor, plan.client);
  if (plan.status !== "IN_REVIEW") throw new Error("Só é possível aprovar um planejamento em revisão.");
  const result = await prisma.$transaction(async (tx) => {
    const moved = await tx.content.updateMany({ where: { planId, status: "IDEA" }, data: { status: "COPY" } });
    await tx.contentPlan.update({ where: { id: planId }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: actor.userId } });
    return moved.count;
  });
  await prisma.auditLog.create({
    data: { agencyId: actor.agencyId, userId: actor.userId, clientId: plan.clientId, action: "plan.approve", entity: "ContentPlan", entityId: planId, data: { contentsSentToProduction: result } },
  });
  return { sentToProduction: result };
}
