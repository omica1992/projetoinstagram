import mammoth from "mammoth";
import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertClientAccess, type ActorContext } from "@mibia/core";
import { getStorage } from "@mibia/storage";
import { runStructuredTask } from "../llm";

/**
 * Leitura de materiais institucionais (seção 4.1 / 14: PDF e documentos).
 * - PDF: enviado ao Claude como documento (lê texto, tabelas e imagens das páginas).
 * - DOCX: texto extraído localmente (mammoth) e resumido pelo Claude.
 * - TXT/MD/CSV: texto direto, resumido pelo Claude.
 * - XLSX/PPTX/DOC antigos: sem leitura automática por enquanto (SKIPPED) — exportar como PDF.
 */
export const TEXT_MIME = ["text/plain", "text/markdown", "text/csv"];
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_TEXT_CHARS = 400_000;

export const documentSummarySchema = z.object({
  summary: z.string().describe("Resumo fiel do documento em até 400 palavras, focado no que importa para o marketing do cliente"),
  keyFacts: z.array(z.string()).describe("Fatos objetivos úteis para criar conteúdo: produtos, preços, diferenciais, números, políticas, públicos"),
});

export function readableKind(mimeType: string): "pdf" | "docx" | "text" | null {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === DOCX_MIME) return "docx";
  if (TEXT_MIME.includes(mimeType)) return "text";
  return null;
}

export async function readClientDocument(actor: ActorContext, documentId: string) {
  const doc = await prisma.clientDocument.findUnique({ where: { id: documentId }, include: { client: { select: { id: true, agencyId: true } } } });
  if (!doc) return { skipped: "não encontrado" };
  assertClientAccess(actor, doc.client);
  const kind = readableKind(doc.mimeType);
  if (!kind || (kind === "pdf" && doc.sizeBytes > MAX_PDF_BYTES)) {
    await prisma.clientDocument.update({ where: { id: doc.id }, data: { aiStatus: "SKIPPED" } });
    return { skipped: "formato sem leitura automática" };
  }

  try {
    const bytes = await getStorage().get(doc.fileKey);
    let extractedText = doc.extractedText;
    if (kind === "docx") extractedText = (await mammoth.extractRawText({ buffer: bytes })).value;
    if (kind === "text") extractedText = bytes.toString("utf8");
    extractedText = extractedText?.slice(0, MAX_TEXT_CHARS) ?? null;

    const { data } = await runStructuredTask({
      actor,
      clientId: doc.clientId,
      task: "DOCUMENT_READING",
      skillSlugs: [],
      userPrompt:
        `Leia o material institucional "${doc.title}" deste cliente. Resuma com fidelidade e liste os fatos objetivos úteis para o marketing. ` +
        `Não acrescente nada que não esteja no documento.` +
        (kind === "pdf" ? "" : `\n\n<documento>\n${extractedText ?? ""}\n</documento>`),
      attachments:
        kind === "pdf"
          ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") }, title: doc.title }]
          : undefined,
      schema: documentSummarySchema,
      mock: () => ({
        summary: `Resumo simulado de "${doc.title}". ${extractedText ? extractedText.slice(0, 300) : ""}`.trim(),
        keyFacts: (extractedText ?? "").split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 10).slice(0, 5),
      }),
      maxTokens: 8000,
    });
    await prisma.clientDocument.update({
      where: { id: doc.id },
      data: { extractedText, summary: data.summary, keyFacts: data.keyFacts, aiStatus: "DONE", aiError: null },
    });
    return { summary: data.summary };
  } catch (e) {
    await prisma.clientDocument.update({ where: { id: doc.id }, data: { aiStatus: "ERROR", aiError: (e instanceof Error ? e.message : String(e)).slice(0, 500) } });
    throw e;
  }
}
