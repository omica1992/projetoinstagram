import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertClientAccess, type ActorContext } from "@mibia/core";
import { getStorage } from "@mibia/storage";
import { runStructuredTask } from "../llm";

/** Tipos de imagem aceitos pela Vision da Claude API. */
export const VISION_MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type VisionMime = (typeof VISION_MIME_TYPES)[number];
const MAX_VISION_BYTES = 5 * 1024 * 1024;

export const imageAnalysisSchema = z.object({
  description: z.string().describe("Descrição objetiva da imagem em uma ou duas frases"),
  people: z.array(z.string()).describe("Pessoas visíveis (ex.: mulher sorrindo, equipe, criança) — sem identificar quem são"),
  products: z.array(z.string()).describe("Produtos ou objetos de destaque"),
  environments: z.array(z.string()).describe("Ambientes e cenários (ex.: cozinha, consultório, ao ar livre)"),
  colors: z.array(z.string()).describe("Cores predominantes"),
  mood: z.string().describe("Clima/emoção transmitido"),
  tags: z.array(z.string()).describe("5 a 12 palavras-chave curtas, em minúsculas, para busca"),
});
export type ImageAnalysis = z.infer<typeof imageAnalysisSchema>;

/** Resposta simulada (modo sem chave): tags a partir do nome do arquivo. */
export function mockImageAnalysis(title: string): ImageAnalysis {
  const words = title
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .split(/[^a-zà-ú0-9]+/)
    .filter((w) => w.length > 2);
  return {
    description: `Imagem "${title}" (análise simulada).`,
    people: [],
    products: [],
    environments: [],
    colors: [],
    mood: "neutro",
    tags: Array.from(new Set(words)).slice(0, 8),
  };
}

export function analysisToTags(a: ImageAnalysis): string[] {
  return Array.from(
    new Set([...a.tags, ...a.people, ...a.products, ...a.environments].map((t) => t.trim().toLowerCase()).filter(Boolean)),
  ).slice(0, 30);
}

/**
 * Analisa uma imagem do banco do cliente com Vision e grava descrição e tags.
 * Usado pelo worker (fila "ai-tasks") logo após o upload.
 */
export async function tagImageAsset(actor: ActorContext, assetId: string) {
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: { client: { select: { id: true, agencyId: true } } } });
  if (!asset) return { skipped: "não encontrado" };
  assertClientAccess(actor, asset.client);

  if (!VISION_MIME_TYPES.includes(asset.mimeType as VisionMime) || asset.sizeBytes > MAX_VISION_BYTES) {
    await prisma.asset.update({ where: { id: asset.id }, data: { aiStatus: "SKIPPED" } });
    return { skipped: "formato ou tamanho não suportado pela análise" };
  }

  try {
    const bytes = await getStorage().get(asset.fileKey);
    const { data } = await runStructuredTask({
      actor,
      clientId: asset.clientId,
      task: "IMAGE_TAGGING",
      skillSlugs: [],
      userPrompt:
        "Analise esta imagem do banco de imagens do cliente para catalogação e busca. Descreva o que aparece, identifique pessoas (sem nomear), produtos e ambientes, e gere palavras-chave em português.",
      attachments: [
        { type: "image", source: { type: "base64", media_type: asset.mimeType as VisionMime, data: bytes.toString("base64") } },
      ],
      schema: imageAnalysisSchema,
      mock: () => mockImageAnalysis(asset.title),
      maxTokens: 2000,
    });
    await prisma.asset.update({
      where: { id: asset.id },
      data: { aiDescription: data.description, aiTags: analysisToTags(data), aiStatus: "DONE", aiError: null, aiTaggedAt: new Date() },
    });
    return { tags: analysisToTags(data) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await prisma.asset.update({ where: { id: asset.id }, data: { aiStatus: "ERROR", aiError: message.slice(0, 500) } });
    throw e;
  }
}
