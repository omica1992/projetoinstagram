"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@mibia/db";
import {
  assertCan, assertClientAccess, brandColorSchema, clientCreateSchema, clientProfileSchema,
} from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";
import { deleteFileByKey, saveClientFile } from "@/lib/storage";
import { enqueueAiJob } from "@/lib/queue";
import { isInternalAiEnabled, readableKind } from "@mibia/ai";

async function loadOwnedClient(clientId: string) {
  const user = await requireUser();
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  assertClientAccess(user.actor, client);
  return { user, client };
}

export async function createClientAction(_: ActionState, formData: FormData): Promise<ActionState> {
  let id: string;
  try {
    const user = await requireUser();
    assertCan(user.role, "client.write");
    const data = clientCreateSchema.parse({
      name: formData.get("name"),
      segment: formData.get("segment") || undefined,
      contractedPostsPerMonth: formData.get("contractedPostsPerMonth") || undefined,
    });
    const client = await prisma.client.create({
      data: { ...data, agencyId: user.agencyId, profile: { create: {} }, brand: { create: {} } },
    });
    await audit(user, "client.create", "Client", client.id, { name: client.name }, client.id);
    id = client.id;
  } catch (e) {
    return toErrorState(e);
  }
  redirect(`/clientes/${id}/conhecimento`);
}

export async function updateClientBasicsAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const { user } = await loadOwnedClient(clientId);
    assertCan(user.role, "client.write");
    const data = clientCreateSchema.parse({
      name: formData.get("name"),
      segment: formData.get("segment") || undefined,
      contractedPostsPerMonth: formData.get("contractedPostsPerMonth") || undefined,
    });
    const status = formData.get("status");
    await prisma.client.update({
      where: { id: clientId },
      data: {
        ...data,
        segment: data.segment ?? null,
        contractedPostsPerMonth: data.contractedPostsPerMonth ?? null,
        ...(status === "ACTIVE" || status === "PAUSED" || status === "ARCHIVED" ? { status } : {}),
      },
    });
    await audit(user, "client.update", "Client", clientId, data, clientId);
    revalidatePath(`/clientes/${clientId}`);
    return { ok: true, message: "Dados atualizados." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function updateProfileAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const { user } = await loadOwnedClient(clientId);
    assertCan(user.role, "knowledge.write");
    const raw = Object.fromEntries(
      Object.keys(clientProfileSchema.shape).map((k) => [k, (formData.get(k) as string | null) ?? undefined]),
    );
    const data = clientProfileSchema.parse(raw);

    // Personas: blocos "nome | descrição" por linha
    const personas = String(formData.get("personas") ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name, ...rest] = l.split("|");
        return { name: name.trim(), description: rest.join("|").trim() };
      });

    // Campos não preenchidos viram null (limpar campo deve apagar o valor)
    const nullable = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? null]));
    await prisma.clientProfile.upsert({
      where: { clientId },
      create: { clientId, ...nullable, recommendedWords: data.recommendedWords, forbiddenWords: data.forbiddenWords, personas },
      update: { ...nullable, recommendedWords: data.recommendedWords, forbiddenWords: data.forbiddenWords, personas },
    });
    await audit(user, "client.knowledge.update", "ClientProfile", clientId, {}, clientId);
    revalidatePath(`/clientes/${clientId}`, "layout");
    return { ok: true, message: "Base de conhecimento salva." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function updateBrandAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const { user } = await loadOwnedClient(clientId);
    assertCan(user.role, "brand.write");
    const names = formData.getAll("colorName").map(String);
    const hexes = formData.getAll("colorHex").map(String);
    const roles = formData.getAll("colorRole").map(String);
    const colors = names
      .map((name, i) => ({ name: name.trim(), hex: (hexes[i] ?? "").trim().toUpperCase(), role: roles[i] }))
      .filter((c) => c.name || c.hex)
      .map((c) => brandColorSchema.parse(c));

    const text = (k: string) => {
      const v = String(formData.get(k) ?? "").trim();
      return v ? v : null;
    };
    const data = {
      colors,
      primaryFont: text("primaryFont"),
      secondaryFont: text("secondaryFont"),
      graphicStyle: text("graphicStyle"),
      photographicStyle: text("photographicStyle"),
      visualGuidelines: text("visualGuidelines"),
    };
    await prisma.brandIdentity.upsert({ where: { clientId }, create: { clientId, ...data }, update: data });
    await audit(user, "client.brand.update", "BrandIdentity", clientId, {}, clientId);
    revalidatePath(`/clientes/${clientId}`, "layout");
    return { ok: true, message: "Identidade visual salva." };
  } catch (e) {
    return toErrorState(e);
  }
}

const TEXT_TYPES = ["text/plain", "text/markdown", "text/csv"];
const DOC_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  ...TEXT_TYPES,
];

export async function uploadDocumentAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const { user } = await loadOwnedClient(clientId);
    assertCan(user.role, "knowledge.write");
    const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return { error: "Selecione ao menos um arquivo." };
    for (const file of files) {
      if (file.type && !DOC_TYPES.includes(file.type)) return { error: `Formato não suportado: ${file.name}` };
    }
    for (const file of files) {
      const saved = await saveClientFile(clientId, "documents", file);
      // Texto simples já entra no contexto; a IA lê PDF, DOCX e texto e gera resumo + fatos-chave em segundo plano
      const extractedText = TEXT_TYPES.includes(saved.mimeType) ? saved.bytes.toString("utf8").slice(0, 200_000) : null;
      const readable = readableKind(saved.mimeType) !== null;
      const doc = await prisma.clientDocument.create({
        data: {
          clientId,
          title: file.name,
          fileKey: saved.key,
          mimeType: saved.mimeType,
          sizeBytes: saved.size,
          extractedText,
          aiStatus: readable ? "PENDING" : "SKIPPED",
          uploadedById: user.id,
        },
      });
      if (readable) await enqueueAiJob({ name: "DOCUMENT_READING", data: { documentId: doc.id, userId: user.id } });
      await audit(user, "client.document.upload", "ClientDocument", doc.id, { title: file.name }, clientId);
    }
    revalidatePath(`/clientes/${clientId}/documentos`);
    return { ok: true, message: `${files.length} arquivo(s) enviado(s). ` + (isInternalAiEnabled() ? "A IA vai ler os documentos compatíveis." : "Peça ao Claude para ler os documentos pendentes.") };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function deleteDocumentAction(clientId: string, documentId: string) {
  const { user } = await loadOwnedClient(clientId);
  assertCan(user.role, "knowledge.write");
  const doc = await prisma.clientDocument.findFirst({ where: { id: documentId, clientId } });
  if (!doc) return;
  await prisma.clientDocument.delete({ where: { id: doc.id } });
  await deleteFileByKey(doc.fileKey);
  await audit(user, "client.document.delete", "ClientDocument", doc.id, { title: doc.title }, clientId);
  revalidatePath(`/clientes/${clientId}/documentos`);
}

export async function rereadDocumentAction(clientId: string, documentId: string) {
  const { user } = await loadOwnedClient(clientId);
  assertCan(user.role, "knowledge.write");
  assertCan(user.role, "ai.use");
  const doc = await prisma.clientDocument.findFirst({ where: { id: documentId, clientId } });
  if (!doc || !readableKind(doc.mimeType)) return;
  await prisma.clientDocument.update({ where: { id: doc.id }, data: { aiStatus: "PENDING", aiError: null } });
  await enqueueAiJob({ name: "DOCUMENT_READING", data: { documentId: doc.id, userId: user.id } });
  revalidatePath(`/clientes/${clientId}/documentos`);
}
