import type { AssetsApi } from "./platform";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml"];
export const ANALYZABLE = ["image/jpeg", "image/png", "image/gif", "image/webp"];
export const DOC_TYPES = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/markdown", "text/csv"];
export const MAX_BYTES = 20 * 1024 * 1024;

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Tipo correto do arquivo pela extensão. Fontes e textos costumam chegar sem tipo (ou com um tipo antigo),
 *  e o armazenamento do claude.ai recusa o envio sem o tipo exato. */
const BY_EXT: Record<string, string> = {
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", pdf: "application/pdf",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", docx: DOCX_TYPE,
};
export function fileType(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (BY_EXT[ext]) return BY_EXT[ext];
  return (file.type || "application/octet-stream").split(";")[0].trim();
}

/** Formatos que o armazenamento do claude.ai aceita guardar (Word não é aceito: guardamos só o texto). */
export function canStore(type: string) {
  return /^(image|video|font)\//.test(type) || type === "application/pdf" || ["text/plain", "text/markdown", "text/csv"].includes(type);
}

export async function uploadAsset(assets: AssetsApi, file: File) {
  if (file.size > MAX_BYTES) throw new Error(`"${file.name}" passa de 20 MB.`);
  const type = fileType(file);
  if (!canStore(type)) throw new Error(`"${file.name}": este formato não pode ser guardado.`);
  return assets.upload(file, { type });
}

/** Mensagens para recusas do armazenamento de arquivos. */
export function assetErrorMessage(e: unknown, name = "o arquivo"): string | null {
  const code = (e as { code?: string })?.code;
  if (code === "unsupported_type") return `O formato de ${name} não é aceito pelo armazenamento do claude.ai.`;
  if (code === "too_large") return `${name} é grande demais.`;
  if (code === "quota_or_state") return "O espaço de arquivos desta página acabou (ou ela não aceita envios agora). Apague arquivos antigos e tente de novo.";
  if (code === "not_uploader" || code === "not_granted") return "Só Editores desta página podem enviar arquivos.";
  if (code === "rate_limited") return "Muitos envios seguidos. Aguarde alguns segundos.";
  return null;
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

/** Renderiza páginas de um PDF como imagens (para o Claude ver amostras de cor, logos e grafismos do manual). */
export async function renderPdfPages(file: Blob, maxPages: number, maxSide = 1400): Promise<Blob[]> {
  if (typeof pdfjsLib === "undefined") return [];
  pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.js";
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = Math.min(pdf.numPages, maxPages);
  // Distribui as páginas pelo manual (capa, cores, tipografia e aplicações costumam estar espalhadas)
  const pages = n >= pdf.numPages ? Array.from({ length: n }, (_, i) => i + 1) : Array.from({ length: n }, (_, i) => 1 + Math.round((i * (pdf.numPages - 1)) / (n - 1 || 1)));
  const out: Blob[] = [];
  for (const num of Array.from(new Set(pages))) {
    const page = await pdf.getPage(num);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, maxSide / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (blob) out.push(blob);
  }
  return out;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(1).replace(".", ",") + " GB";
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1).replace(".", ",") + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/**
 * Otimiza uma imagem antes de guardar: reduz para no máximo `maxSide` px no lado maior (2160 px = 2× o feed do Instagram,
 * sobra qualidade para recortes) e recomprime. Fotos viram JPEG de alta qualidade; imagens com transparência (logos,
 * recortes) continuam PNG. Só troca se o resultado ficar menor. GIF e SVG não são alterados.
 */
export async function optimizeImage(file: File, maxSide = 2160): Promise<{ file: File; before: number; after: number; changed: boolean }> {
  const type = fileType(file);
  const same = { file, before: file.size, after: file.size, changed: false };
  if (!["image/jpeg", "image/png", "image/webp"].includes(type)) return same;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    let transparent = false;
    if (type !== "image/jpeg") {
      const px = ctx.getImageData(0, 0, w, h).data;
      for (let i = 3; i < px.length; i += 4 * 7) if (px[i] < 250) { transparent = true; break; }
    }
    const outType = transparent ? "image/png" : "image/jpeg";
    if (!transparent) { // JPEG não tem transparência: fundo branco por segurança
      ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, w, h);
    }
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, outType, 0.86));
    if (!blob || blob.size >= file.size * 0.95) return same;
    const name = file.name.replace(/\.[^.]+$/, "") + (outType === "image/png" ? ".png" : ".jpg");
    return { file: new File([blob], name, { type: outType }), before: file.size, after: blob.size, changed: true };
  } catch { return same; } finally { URL.revokeObjectURL(url); }
}
