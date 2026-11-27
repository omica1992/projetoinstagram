"use server";

import { imageSize } from "image-size";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type AssetKind, type ReferenceType } from "@mibia/db";
import { assertCan, assertClientAccess, wordList } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";
import { enqueueAiJob } from "@/lib/queue";
import { isInternalAiEnabled } from "@mibia/ai";
import { deleteFileByKey, saveClientFile } from "@/lib/storage";

const ASSET_KINDS = ["LOGO", "IMAGE", "VIDEO", "GRAPHIC_ELEMENT", "TEXTURE", "ICON", "FRAME", "TEMPLATE", "FONT", "APPROVED_DESIGN", "REJECTED_DESIGN", "OTHER"] as const;
const REFERENCE_TYPES = ["IMAGE", "VIDEO", "POST_LINK", "DESIGN", "COPY", "CAMPAIGN"] as const;

const IMAGE_MIME = /^image\/(jpeg|png|gif|webp|svg\+xml)$/;
const VIDEO_MIME = /^video\/(mp4|quicktime|webm)$/;
const FONT_MIME = /^(font\/(ttf|otf|woff2?)|application\/(x-font-ttf|x-font-otf|font-woff|octet-stream))$/;

function acceptsFile(kind: AssetKind, mime: string, name: string) {
  if (kind === "VIDEO") return VIDEO_MIME.test(mime);
  if (kind === "FONT") return FONT_MIME.test(mime) || /\.(ttf|otf|woff2?)$/i.test(name);
  if (kind === "TEMPLATE" || kind === "OTHER") return IMAGE_MIME.test(mime) || mime === "application/pdf";
  return IMAGE_MIME.test(mime);
}

async function ownedClient(clientId: string, permission: "asset.write" | "brand.write" = "asset.write") {
  const user = await requireUser();
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  assertClientAccess(user.actor, client);
  assertCan(user.role, permission);
  return user;
}

function revalidateClient(clientId: string) {
  revalidatePath(`/clientes/${clientId}`, "layout");
}

// ─────────────── Banco de imagens / biblioteca visual ───────────────

export async function uploadAssetsAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await ownedClient(clientId);
    const kind = z.enum(ASSET_KINDS).parse(formData.get("kind") ?? "IMAGE");
    const folderIdRaw = String(formData.get("folderId") ?? "");
    const folder = folderIdRaw ? await prisma.assetFolder.findFirst({ where: { id: folderIdRaw, clientId } }) : null;
    const tags = wordList.parse(String(formData.get("tags") ?? "")).map((t) => t.toLowerCase());
    const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return { error: "Selecione ao menos um arquivo." };
    const invalid = files.find((f) => !acceptsFile(kind, f.type, f.name));
    if (invalid) return { error: `Formato não aceito para este tipo: ${invalid.name}` };

    let queued = 0;
    for (const file of files) {
      const saved = await saveClientFile(clientId, kind === "IMAGE" ? "images" : "brand", file);
      let width: number | undefined;
      let height: number | undefined;
      if (IMAGE_MIME.test(saved.mimeType)) {
        try {
          const dim = imageSize(saved.bytes);
          width = dim.width;
          height = dim.height;
        } catch {
          /* dimensões opcionais */
        }
      }
      const analyzable = /^image\/(jpeg|png|gif|webp)$/.test(saved.mimeType);
      const asset = await prisma.asset.create({
        data: {
          clientId,
          folderId: folder?.id,
          kind,
          title: file.name.replace(/\.[^.]+$/, ""),
          fileKey: saved.key,
          mimeType: saved.mimeType,
          sizeBytes: saved.size,
          width,
          height,
          tags,
          aiStatus: analyzable ? "PENDING" : "SKIPPED",
          uploadedById: user.id,
        },
      });
      if (analyzable && (await enqueueAiJob({ name: "IMAGE_TAGGING", data: { assetId: asset.id, userId: user.id } }))) queued++;
    }
    await audit(user, "asset.upload", "Asset", undefined, { count: files.length, kind }, clientId);
    revalidateClient(clientId);
    const pending = files.length - queued;
    return {
      ok: true,
      message:
        `${files.length} arquivo(s) enviado(s).` +
        (queued ? ` A IA está analisando ${queued} imagem(ns).` : "") +
        (pending && queued === 0 && files.some((f) => /^image\/(jpeg|png|gif|webp)$/.test(f.type))
          ? isInternalAiEnabled() ? " A análise por IA ficará pendente (fila indisponível)." : " Peça ao Claude para analisar as imagens pendentes."
          : ""),
    };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function updateAssetAction(clientId: string, assetId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await ownedClient(clientId);
    const asset = await prisma.asset.findFirst({ where: { id: assetId, clientId } });
    if (!asset) return { error: "Imagem não encontrada." };
    const title = z.string().trim().min(1, "Informe um título.").max(200).parse(formData.get("title"));
    const tags = wordList.parse(String(formData.get("tags") ?? "")).map((t) => t.toLowerCase());
    const folderIdRaw = String(formData.get("folderId") ?? "");
    const folder = folderIdRaw ? await prisma.assetFolder.findFirst({ where: { id: folderIdRaw, clientId } }) : null;
    await prisma.asset.update({ where: { id: asset.id }, data: { title, tags, folderId: folder?.id ?? null } });
    await audit(user, "asset.update", "Asset", asset.id, { title, tags }, clientId);
    revalidateClient(clientId);
    return { ok: true, message: "Salvo." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function toggleFavoriteAction(clientId: string, assetId: string) {
  await ownedClient(clientId);
  const asset = await prisma.asset.findFirst({ where: { id: assetId, clientId } });
  if (!asset) return;
  await prisma.asset.update({ where: { id: asset.id }, data: { favorite: !asset.favorite } });
  revalidateClient(clientId);
}

export async function retagAssetAction(clientId: string, assetId: string) {
  const user = await ownedClient(clientId);
  assertCan(user.role, "ai.use");
  const asset = await prisma.asset.findFirst({ where: { id: assetId, clientId } });
  if (!asset) return;
  await prisma.asset.update({ where: { id: asset.id }, data: { aiStatus: "PENDING", aiError: null } });
  await enqueueAiJob({ name: "IMAGE_TAGGING", data: { assetId: asset.id, userId: user.id } });
  revalidateClient(clientId);
}

export async function deleteAssetAction(clientId: string, assetId: string) {
  const user = await ownedClient(clientId);
  const asset = await prisma.asset.findFirst({ where: { id: assetId, clientId } });
  if (!asset) return;
  await prisma.asset.delete({ where: { id: asset.id } });
  await deleteFileByKey(asset.fileKey);
  await audit(user, "asset.delete", "Asset", asset.id, { title: asset.title, kind: asset.kind }, clientId);
  revalidateClient(clientId);
}

export async function createFolderAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await ownedClient(clientId);
    const name = z.string().trim().min(1, "Informe o nome da pasta.").max(80).parse(formData.get("name"));
    if (await prisma.assetFolder.findFirst({ where: { clientId, name } })) return { error: "Já existe uma pasta com este nome." };
    const folder = await prisma.assetFolder.create({ data: { clientId, name } });
    await audit(user, "asset.folder.create", "AssetFolder", folder.id, { name }, clientId);
    revalidateClient(clientId);
    return { ok: true, message: `Pasta "${name}" criada.` };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function deleteFolderAction(clientId: string, folderId: string) {
  const user = await ownedClient(clientId);
  const folder = await prisma.assetFolder.findFirst({ where: { id: folderId, clientId } });
  if (!folder) return;
  // As imagens continuam no banco, apenas saem da pasta (onDelete: SetNull)
  await prisma.assetFolder.delete({ where: { id: folder.id } });
  await audit(user, "asset.folder.delete", "AssetFolder", folder.id, { name: folder.name }, clientId);
  revalidateClient(clientId);
}

// ─────────────── Banco de referências ───────────────

const referenceSchema = z
  .object({
    type: z.enum(REFERENCE_TYPES),
    title: z.string().trim().min(2, "Informe um título.").max(200),
    url: z.string().trim().url("Link inválido.").optional().or(z.literal("").transform(() => undefined)),
    content: z.string().trim().max(10_000).optional(),
    theme: z.string().trim().max(120).optional(),
    format: z.string().trim().max(60).optional(),
    style: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(2000).optional(),
  });

export async function createReferenceAction(clientId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await ownedClient(clientId);
    const text = (k: string) => {
      const v = String(formData.get(k) ?? "").trim();
      return v || undefined;
    };
    const data = referenceSchema.parse({
      type: formData.get("type"),
      title: formData.get("title"),
      url: text("url") ?? "",
      content: text("content"),
      theme: text("theme"),
      format: text("format"),
      style: text("style"),
      notes: text("notes"),
    });
    const file = formData.get("file");
    let fileKey: string | undefined;
    let mimeType: string | undefined;
    if (file instanceof File && file.size > 0) {
      if (!IMAGE_MIME.test(file.type) && !VIDEO_MIME.test(file.type) && file.type !== "application/pdf") {
        return { error: "Arquivo de referência deve ser imagem, vídeo ou PDF." };
      }
      const saved = await saveClientFile(clientId, "references", file);
      fileKey = saved.key;
      mimeType = saved.mimeType;
    }
    if (!fileKey && !data.url && !data.content) return { error: "Informe um link, um arquivo ou o texto da referência." };
    const ref = await prisma.reference.create({
      data: { clientId, ...data, type: data.type as ReferenceType, fileKey, mimeType, createdById: user.id },
    });
    await audit(user, "reference.create", "Reference", ref.id, { title: ref.title, type: ref.type }, clientId);
    revalidateClient(clientId);
    return { ok: true, message: "Referência salva." };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function deleteReferenceAction(clientId: string, referenceId: string) {
  const user = await ownedClient(clientId);
  const ref = await prisma.reference.findFirst({ where: { id: referenceId, clientId } });
  if (!ref) return;
  await prisma.reference.delete({ where: { id: ref.id } });
  if (ref.fileKey) await deleteFileByKey(ref.fileKey);
  await audit(user, "reference.delete", "Reference", ref.id, { title: ref.title }, clientId);
  revalidateClient(clientId);
}
