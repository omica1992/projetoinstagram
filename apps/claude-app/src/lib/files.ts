import type { AssetsApi } from "./platform";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml"];
export const ANALYZABLE = ["image/jpeg", "image/png", "image/gif", "image/webp"];
export const DOC_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain", "text/markdown", "text/csv",
];
export const MAX_BYTES = 20 * 1024 * 1024;

export async function uploadAsset(assets: AssetsApi, file: File) {
  if (file.size > MAX_BYTES) throw new Error(`"${file.name}" passa de 20 MB.`);
  return assets.upload(file);
}

export function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith("image/")) return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve(null); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

/** Extrai o texto de PDF, DOCX ou texto simples, no próprio navegador. */
export async function extractText(file: Blob, mimeType: string): Promise<string | null> {
  if (mimeType.startsWith("text/")) return (await file.text()).slice(0, 200_000);
  if (mimeType === "application/pdf" && typeof pdfjsLib !== "undefined") {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(pdf.numPages, 200); i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map((it) => it.str ?? "").join(" "));
    }
    return pages.join("\n\n").replace(/[ \t]+/g, " ").slice(0, 200_000);
  }
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" && typeof mammoth !== "undefined") {
    return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.slice(0, 200_000);
  }
  return null;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}
