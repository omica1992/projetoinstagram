import type { Brand, ClientFile, Format } from "./model";

/**
 * Designs editáveis (seção 6.5): cada peça é um conjunto de camadas (texto, forma, imagem, logo),
 * nunca uma imagem achatada. O Claude monta as camadas; a pessoa edita; a exportação gera o PNG.
 */
export interface DesignLayer {
  id: string;
  type: "text" | "rect" | "image";
  name: string;
  x: number; y: number; w: number; h: number;
  // texto
  text?: string; fontFamily?: string; fontSize?: number; fontWeight?: number; color?: string; align?: "left" | "center" | "right"; lineHeight?: number;
  // forma
  fill?: string; radius?: number; opacity?: number;
  // imagem (do banco do cliente ou logo)
  fileId?: string; fit?: "cover" | "contain";
}
export interface Design { id: string; name: string; width: number; height: number; background: string; layers: DesignLayer[] }

export const SIZES: Record<Format, { width: number; height: number; label: string }> = {
  FEED: { width: 1080, height: 1350, label: "Feed 1080×1350" },
  PHOTO: { width: 1080, height: 1350, label: "Feed 1080×1350" },
  CAROUSEL: { width: 1080, height: 1350, label: "Slide 1080×1350" },
  STORIES: { width: 1080, height: 1920, label: "Stories 1080×1920" },
  REELS: { width: 1080, height: 1920, label: "Capa de reels 1080×1920" },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);

/** Corrige o que vier fora do lugar: tamanho do formato, cores em HEX, só imagens que existem, camadas dentro da peça. */
export function sanitizeDesign(raw: Partial<Design>, format: Format, brand: Brand, files: ClientFile[], idx: number): Design {
  const { width, height } = SIZES[format];
  const fileIds = new Set(files.map((f) => f.id));
  const fallbackColor = brand.colors?.find((c) => c.role === "primary")?.hex ?? "#222222";
  const color = (c: unknown, d: string) => (typeof c === "string" && HEX.test(c) ? c.toUpperCase() : d);
  const layers = (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 30).flatMap((l, i): DesignLayer[] => {
    if (!l || typeof l !== "object") return [];
    const type = l.type === "text" || l.type === "rect" || l.type === "image" ? l.type : null;
    if (!type) return [];
    if (type === "image" && (!l.fileId || !fileIds.has(l.fileId))) return []; // nunca inventar imagem
    const base: DesignLayer = {
      id: `l${i}`, type, name: String(l.name ?? type).slice(0, 40),
      x: clamp(l.x, -width, width * 2, 0), y: clamp(l.y, -height, height * 2, 0),
      w: clamp(l.w, 10, width * 2, width), h: clamp(l.h, 10, height * 2, 100), opacity: clamp(l.opacity, 0, 1, 1),
    };
    if (type === "text") {
      return [{ ...base, text: String(l.text ?? "").slice(0, 600), fontFamily: String(l.fontFamily || brand.primaryFont || "Inter"), fontSize: clamp(l.fontSize, 12, 300, 56),
        fontWeight: clamp(l.fontWeight, 100, 900, 600), color: color(l.color, "#111111"), align: l.align === "center" || l.align === "right" ? l.align : "left", lineHeight: clamp(l.lineHeight, 0.8, 2, 1.15) }];
    }
    if (type === "rect") return [{ ...base, fill: color(l.fill, fallbackColor), radius: clamp(l.radius, 0, 600, 0) }];
    return [{ ...base, fileId: l.fileId, fit: l.fit === "contain" ? "contain" : "cover" }];
  });
  return { id: `d${idx}`, name: String(raw.name ?? `Peça ${idx + 1}`).slice(0, 60), width, height, background: color(raw.background, brand.colors?.find((c) => c.role === "neutral")?.hex ?? "#FFFFFF"), layers };
}

// ───────────── Fontes da marca ─────────────

const loadedLinks = new Set<string>();
/** Carrega as fontes da marca: arquivos enviados (pelo nome do arquivo) e, se existirem no Google Fonts, as da identidade. */
export async function loadBrandFonts(brand: Brand, fontFiles: ClientFile[]) {
  for (const fam of [brand.primaryFont, brand.secondaryFont].filter(Boolean) as string[]) {
    const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fam).replace(/%20/g, "+")}:wght@400;600;700;800&display=swap`;
    if (loadedLinks.has(href)) continue;
    loadedLinks.add(href);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }
  await Promise.all(fontFiles.map(async (f) => {
    try { const face = new FontFace(f.title, `url(${f.url})`); document.fonts.add(await face.load()); } catch { /* arquivo de fonte inválido: segue com a substituta */ }
  }));
}

export function fontFamilies(brand: Brand, fontFiles: ClientFile[]) {
  return Array.from(new Set([brand.primaryFont, brand.secondaryFont, ...fontFiles.map((f) => f.title)].filter(Boolean) as string[]));
}

// ───────────── Desenho ─────────────

const imageCache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(url: string) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = url; }));
  }
  return imageCache.get(url)!;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

export async function drawDesign(canvas: HTMLCanvasElement, d: Design, files: ClientFile[], selectedId?: string | null) {
  canvas.width = d.width;
  canvas.height = d.height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = d.background;
  ctx.fillRect(0, 0, d.width, d.height);
  for (const l of d.layers) {
    ctx.save();
    ctx.globalAlpha = l.opacity ?? 1;
    if (l.type === "rect") {
      ctx.fillStyle = l.fill ?? "#000";
      ctx.beginPath();
      ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0);
      ctx.fill();
    } else if (l.type === "image") {
      const f = files.find((x) => x.id === l.fileId);
      if (f) {
        try {
          const img = await loadImage(f.url);
          const s = l.fit === "contain" ? Math.min(l.w / img.width, l.h / img.height) : Math.max(l.w / img.width, l.h / img.height);
          const w = img.width * s, h = img.height * s;
          ctx.beginPath(); ctx.rect(l.x, l.y, l.w, l.h); ctx.clip();
          ctx.drawImage(img, l.x + (l.w - w) / 2, l.y + (l.h - h) / 2, w, h);
        } catch { /* imagem indisponível */ }
      }
    } else if (l.type === "text" && l.text) {
      const size = l.fontSize ?? 48;
      ctx.font = `${l.fontWeight ?? 600} ${size}px "${l.fontFamily}", "Inter", sans-serif`;
      ctx.fillStyle = l.color ?? "#111";
      ctx.textBaseline = "top";
      ctx.textAlign = l.align ?? "left";
      const ax = l.align === "center" ? l.x + l.w / 2 : l.align === "right" ? l.x + l.w : l.x;
      wrap(ctx, l.text, l.w).forEach((line, i) => ctx.fillText(line, ax, l.y + i * size * (l.lineHeight ?? 1.15)));
    }
    ctx.restore();
    if (l.id === selectedId) {
      ctx.save(); ctx.strokeStyle = "#0D6E5B"; ctx.lineWidth = 6; ctx.setLineDash([18, 10]); ctx.strokeRect(l.x, l.y, l.w, l.h); ctx.restore();
    }
  }
}

export async function designToPng(d: Design, files: ClientFile[]): Promise<Blob> {
  const c = document.createElement("canvas");
  await drawDesign(c, d, files, null);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Falha ao gerar a imagem."))), "image/png"));
}

/** Qual camada está no ponto (x,y) — a de cima primeiro. */
export function layerAt(d: Design, x: number, y: number) {
  return [...d.layers].reverse().find((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) ?? null;
}
