"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertCan, assertClientAccess, CONTENT_TYPES, FORMATS, FUNNEL_STAGES, OBJECTIVES, planConfigSchema } from "@mibia/core";
import { applyItemChanges, approvePlan, EDITABLE_FIELDS, planChat, regenerateFields, type EditableField } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";
import { enqueueAiJob } from "@/lib/queue";

function readConfig(fd: FormData) {
  const text = (k: string) => String(fd.get(k) ?? "");
  return planConfigSchema.parse({
    frequency: fd.get("frequency"),
    formats: fd.getAll("formats").map(String),
    funnel: { top: fd.get("funnelTop"), middle: fd.get("funnelMiddle"), bottom: fd.get("funnelBottom") },
    objectives: fd.getAll("objectives").map(String),
    weekdays: fd.getAll("weekdays").map(Number),
    audience: text("audience"),
    themes: text("themes"),
    campaigns: text("campaigns"),
    toneOfVoice: text("toneOfVoice"),
    cta: text("cta"),
    restrictions: text("restrictions"),
    notes: text("notes"),
  });
}

async function loadPlan(planId: string) {
  const user = await requireUser();
  const plan = await prisma.contentPlan.findUnique({ where: { id: planId }, include: { client: true } });
  assertClientAccess(user.actor, plan?.client);
  return { user, plan: plan! };
}

async function startGeneration(userId: string, planId: string): Promise<boolean> {
  const previous = await prisma.contentPlan.findUniqueOrThrow({ where: { id: planId }, select: { status: true } });
  await prisma.contentPlan.update({ where: { id: planId }, data: { status: "GENERATING", generationError: null } });
  const ok = await enqueueAiJob({ name: "PLAN_GENERATION", data: { planId, userId } });
  if (!ok) {
    await prisma.contentPlan.update({
      where: { id: planId },
      data: { status: previous.status === "GENERATING" ? "DRAFT" : previous.status, generationError: "a fila de processamento está indisponível (o worker está rodando?)" },
    });
  }
  return ok;
}

export async function createPlanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  let planId: string;
  try {
    const user = await requireUser();
    assertCan(user.role, "plan.write");
    const clientId = String(fd.get("clientId") ?? "");
    const client = await prisma.client.findUnique({ where: { id: clientId } });
    if (!client) return { error: "Escolha o cliente." };
    assertClientAccess(user.actor, client);
    const [year, month] = z.string().regex(/^\d{4}-\d{2}$/, "Escolha o mês.").parse(fd.get("period")).split("-").map(Number);
    const config = readConfig(fd);
    const existing = await prisma.contentPlan.findUnique({ where: { clientId_year_month: { clientId, year, month } } });
    if (existing) return { error: "Já existe um planejamento deste cliente para este mês. Abra-o na lista para editar ou gerar de novo." };
    const plan = await prisma.contentPlan.create({ data: { clientId, year, month, config, status: "DRAFT" } });
    await audit(user, "plan.create", "ContentPlan", plan.id, { year, month }, clientId);
    planId = plan.id;
    if (fd.get("generate") === "1") await startGeneration(user.id, plan.id);
  } catch (e) {
    return toErrorState(e);
  }
  redirect(`/planejamento/${planId}`);
}

export async function updateConfigAction(planId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { user, plan } = await loadPlan(planId);
    assertCan(user.role, "plan.write");
    if (plan.status === "APPROVED" || plan.status === "GENERATING") return { error: "A configuração não pode mudar agora." };
    const config = readConfig(fd);
    await prisma.contentPlan.update({ where: { id: planId }, data: { config } });
    await audit(user, "plan.config.update", "ContentPlan", planId, {}, plan.clientId);
    revalidatePath(`/planejamento/${planId}`);
    return { ok: true, message: "Configuração salva. Gere de novo para aplicar." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function generatePlanAction(planId: string) {
  const { user, plan } = await loadPlan(planId);
  assertCan(user.role, "plan.write");
  assertCan(user.role, "ai.use");
  if (plan.status === "APPROVED" || plan.status === "GENERATING") return;
  await startGeneration(user.id, planId);
  revalidatePath(`/planejamento/${planId}`);
}

export async function approvePlanAction(planId: string) {
  const user = await requireUser();
  await approvePlan(user.actor, planId);
  revalidatePath(`/planejamento/${planId}`);
  revalidatePath("/planejamento");
}

const itemFieldsSchema = z.object({
  title: z.string().trim().min(2, "Informe o título."),
  theme: z.string().trim(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  format: z.enum(FORMATS),
  objective: z.enum(OBJECTIVES),
  funnelStage: z.enum(FUNNEL_STAGES),
  contentType: z.enum(CONTENT_TYPES),
  audience: z.string().trim(),
  hook: z.string().trim(),
  approach: z.string().trim(),
  centralMessage: z.string().trim(),
  cta: z.string().trim(),
  rationale: z.string().trim(),
  outline: z.string().transform((v) => v.split("\n").map((l) => l.trim()).filter(Boolean)),
});

async function loadItem(planId: string, contentId: string) {
  const { user, plan } = await loadPlan(planId);
  assertCan(user.role, "plan.write");
  if (plan.status === "APPROVED") throw Object.assign(new Error("Planejamento aprovado: edite o card na produção."), { name: "WorkflowError" });
  const content = await prisma.content.findFirst({ where: { id: contentId, planId, status: "IDEA" }, include: { currentVersion: true } });
  if (!content) throw Object.assign(new Error("Pauta não encontrada."), { name: "WorkflowError" });
  return { user, plan, content };
}

export async function updateItemAction(planId: string, contentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { user, plan, content } = await loadItem(planId, contentId);
    const data = itemFieldsSchema.parse(Object.fromEntries(Object.keys(itemFieldsSchema.shape).map((k) => [k, String(fd.get(k) ?? "")])));
    await prisma.$transaction((tx) =>
      applyItemChanges(tx, content, data, { userId: user.id, source: "HUMAN", changeNote: "Edição manual", year: plan.year, month: plan.month }),
    );
    await audit(user, "content.update", "Content", contentId, { fields: "manual" }, plan.clientId);
    revalidatePath(`/planejamento/${planId}`);
    return { ok: true, message: "Pauta salva (nova versão criada)." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function regenerateFieldsAction(planId: string, contentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { user } = await loadItem(planId, contentId);
    const fields = fd.getAll("fields").map(String).filter((f): f is EditableField => (EDITABLE_FIELDS as readonly string[]).includes(f));
    if (!fields.length) return { error: "Marque os campos que a IA deve reescrever." };
    await regenerateFields(user.actor, contentId, fields, String(fd.get("instruction") ?? "").trim());
    revalidatePath(`/planejamento/${planId}`);
    return { ok: true, message: "Campos regenerados. O restante da pauta foi preservado." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function removeItemAction(planId: string, contentId: string) {
  const { user, plan } = await loadItem(planId, contentId);
  await prisma.content.update({ where: { id: contentId }, data: { status: "ARCHIVED", archivedAt: new Date() } });
  await audit(user, "content.archive", "Content", contentId, {}, plan.clientId);
  revalidatePath(`/planejamento/${planId}`);
  redirect(`/planejamento/${planId}`);
}

export async function planChatAction(planId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const user = await requireUser();
    const message = String(fd.get("message") ?? "");
    const { reply } = await planChat(user.actor, planId, message);
    revalidatePath(`/planejamento/${planId}`);
    return { ok: true, message: reply };
  } catch (e) {
    return toErrorState(e);
  }
}
