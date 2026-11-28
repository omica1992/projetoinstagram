import type { Brand, ClientFile, Format } from "./model";
import { metaFromName, readFontMeta, WEIGHT_NAMES, type FontMeta } from "./fonts";

/**
 * Designs editáveis (seção 6.5): cada peça é um conjunto de camadas (texto, forma, imagem, logo),
 * nunca uma imagem achatada. O Claude monta as camadas; a pessoa edita; a exportação gera o PNG.
 */
export interface DesignLayer {
  id: string;
  type: "text" | "rect" | "ellipse" | "image";
  name: string;
  x: number; y: number; w: number; h: number;
  // texto
  text?: string; fontFamily?: string; fontSize?: number; fontWeight?: number; fontStyle?: "normal" | "italic"; letterSpacing?: number; uppercase?: boolean; color?: string; align?: "left" | "center" | "right"; lineHeight?: number;
  // forma
  fill?: string; radius?: number; opacity?: number;
  /** Degradê linear (forma) — ex.: escurecer a base de uma foto para o texto ficar legível. */
  gradient?: { from: string; to: string; angle: number; fromOpacity?: number; toOpacity?: number } | null;
  stroke?: { color: string; width: number } | null;
  /** Sombra (texto, forma ou imagem) para dar profundidade. */
  shadow?: { color: string; blur: number; x: number; y: number; opacity: number } | null;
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
export function sanitizeDesign(raw: Partial<Design>, format: Format, brand: Brand, files: ClientFile[], idx: number, fonts: FontCatalog = []): Design {
  const { width, height } = SIZES[format];
  const fileIds = new Set(files.map((f) => f.id));
  const fallbackColor = brand.colors?.find((c) => c.role === "primary")?.hex ?? "#222222";
  const color = (c: unknown, d: string) => (typeof c === "string" && HEX.test(c) ? c.toUpperCase() : d);
  const layers = (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 30).flatMap((l, i): DesignLayer[] => {
    if (!l || typeof l !== "object") return [];
    const type = l.type === "text" || l.type === "rect" || l.type === "ellipse" || l.type === "image" ? l.type : null;
    if (!type) return [];
    if (type === "image" && (!l.fileId || !fileIds.has(l.fileId))) return []; // nunca inventar imagem
    const sh = l.shadow && typeof l.shadow === "object" ? { color: color(l.shadow.color, "#000000"), blur: clamp(l.shadow.blur, 0, 120, 30), x: clamp(l.shadow.x, -80, 80, 0), y: clamp(l.shadow.y, -80, 80, 12), opacity: clamp(l.shadow.opacity, 0, 1, 0.35) } : null;
    const base: DesignLayer = {
      shadow: sh,
      id: `l${i}`, type, name: String(l.name ?? type).slice(0, 40),
      x: clamp(l.x, -width, width * 2, 0), y: clamp(l.y, -height, height * 2, 0),
      w: clamp(l.w, 10, width * 2, width), h: clamp(l.h, 10, height * 2, 100), opacity: clamp(l.opacity, 0, 1, 1),
    };
    if (type === "text") {
      const fam = matchFamily(fonts, l.fontFamily) ?? fonts[0]?.family ?? String(l.fontFamily || brand.primaryFont || "Inter");
      const entry = fonts.find((f) => f.family === fam);
      const italic = l.fontStyle === "italic" && (!entry || entry.italic);
      return [{ ...base, text: String(l.text ?? "").slice(0, 600), fontFamily: fam, fontSize: clamp(l.fontSize, 12, 300, 56),
        fontWeight: nearestWeight(entry?.weights, clamp(l.fontWeight, 100, 900, 600)), fontStyle: italic ? "italic" : "normal",
        letterSpacing: clamp(l.letterSpacing, -10, 40, 0), uppercase: Boolean(l.uppercase),
        color: color(l.color, "#111111"), align: l.align === "center" || l.align === "right" ? l.align : "left", lineHeight: clamp(l.lineHeight, 0.8, 2, 1.15) }];
    }
    if (type === "rect" || type === "ellipse") {
      const g = l.gradient && typeof l.gradient === "object" ? { from: color(l.gradient.from, fallbackColor), to: color(l.gradient.to, "#000000"), angle: clamp(l.gradient.angle, 0, 360, 90), fromOpacity: clamp(l.gradient.fromOpacity, 0, 1, 1), toOpacity: clamp(l.gradient.toOpacity, 0, 1, 1) } : null;
      const st = l.stroke && typeof l.stroke === "object" ? { color: color(l.stroke.color, fallbackColor), width: clamp(l.stroke.width, 1, 40, 4) } : null;
      return [{ ...base, fill: color(l.fill, fallbackColor), radius: clamp(l.radius, 0, 600, 0), gradient: g, stroke: st }];
    }
    return [{ ...base, fileId: l.fileId, fit: l.fit === "contain" ? "contain" : "cover", radius: clamp(l.radius, 0, 600, 0) }];
  });
  return { id: `d${idx}`, name: String(raw.name ?? `Peça ${idx + 1}`).slice(0, 60), width, height, background: color(raw.background, brand.colors?.find((c) => c.role === "neutral")?.hex ?? "#FFFFFF"), layers };
}

// ───────────── Fontes da marca ─────────────

/** Fontes que o design pode usar, com os pesos realmente disponíveis. */
export interface FontEntry { family: string; weights: number[]; italic: boolean; role: "primary" | "secondary" | "extra"; source: "file" | "google" }
export type FontCatalog = FontEntry[];

const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export function matchFamily(fonts: FontCatalog, name?: string): string | undefined {
  const n = norm(name);
  if (!n) return undefined;
  return (fonts.find((f) => norm(f.family) === n) ?? fonts.find((f) => n.startsWith(norm(f.family)) || norm(f.family).startsWith(n)))?.family;
}
export function nearestWeight(weights: number[] | undefined, w: number) {
  if (!weights?.length) return w;
  return weights.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
}

/** Família/peso/estilo de um arquivo de fonte já guardado (lê o arquivo quando o cadastro é antigo). */
export async function fontFileMeta(f: ClientFile): Promise<FontMeta> {
  if (f.fontFamily) return { family: f.fontFamily, weight: f.fontWeight ?? 400, style: f.fontStyle ?? "normal" };
  try { const r = await fetch(f.url); if (r.ok) return await readFontMeta(await r.arrayBuffer(), f.title); } catch { /* sem acesso ao arquivo */ }
  return metaFromName(f.title);
}

const registered = new Set<string>();
const loadedLinks = new Set<string>();
const ALL_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/**
 * Carrega as fontes da marca e devolve o catálogo:
 * - arquivos enviados: cada arquivo vira um peso/estilo da sua família (Montserrat Black = Montserrat 900);
 * - fontes da identidade que não têm arquivo: buscadas no Google Fonts, em todos os pesos que existirem.
 */
export async function loadBrandFonts(brand: Brand, fontFiles: ClientFile[]): Promise<FontCatalog> {
  const catalog = new Map<string, FontEntry>();
  const metas = await Promise.all(fontFiles.map(async (f) => ({ f, m: await fontFileMeta(f) })));
  await Promise.all(metas.map(async ({ f, m }) => {
    const key = `${m.family}|${m.weight}|${m.style}|${f.url}`;
    if (!registered.has(key)) {
      try { const face = new FontFace(m.family, `url(${f.url})`, { weight: String(m.weight), style: m.style }); document.fonts.add(await face.load()); registered.add(key); }
      catch { return; /* arquivo inválido */ }
    }
    const e = catalog.get(norm(m.family)) ?? { family: m.family, weights: [], italic: false, role: "extra" as const, source: "file" as const };
    if (!e.weights.includes(m.weight)) e.weights.push(m.weight);
    if (m.style === "italic") e.italic = true;
    catalog.set(norm(m.family), e);
  }));
  const roles: [string | undefined, FontEntry["role"]][] = [[brand.primaryFont, "primary"], [brand.secondaryFont, "secondary"]];
  for (const [name, role] of roles) {
    if (!name?.trim()) continue;
    const fam = name.trim();
    const have = [...catalog.values()].find((e) => norm(e.family) === norm(fam) || norm(fam).startsWith(norm(e.family)));
    if (have) { have.role = role; continue; }
    // Um link por peso: o Google recusa o pedido inteiro se um dos pesos não existir
    const famParam = encodeURIComponent(fam).replace(/%20/g, "+");
    const hrefs = ALL_WEIGHTS.flatMap((w) => [`https://fonts.googleapis.com/css2?family=${famParam}:wght@${w}&display=swap`, `https://fonts.googleapis.com/css2?family=${famParam}:ital,wght@1,${w}&display=swap`]);
    await Promise.all(hrefs.map((href) => new Promise<void>((res) => {
      if (loadedLinks.has(href)) return res();
      loadedLinks.add(href);
      const link = document.createElement("link");
      link.rel = "stylesheet"; link.href = href;
      link.onload = () => res(); link.onerror = () => res();
      setTimeout(res, 4000);
      document.head.appendChild(link);
    })));
    const weights = new Set<number>(); let italic = false;
    document.fonts.forEach((ff) => {
      if (norm(ff.family.replace(/["']/g, "")) !== norm(fam)) return;
      const w = Number(ff.weight); if (w) weights.add(w);
      if (ff.style === "italic") italic = true;
    });
    catalog.set(norm(fam), { family: fam, weights: weights.size ? [...weights].sort((a, b) => a - b) : [400, 700], italic, role, source: "google" });
  }
  await Promise.all([...catalog.values()].flatMap((e) => e.weights.map((w) => document.fonts.load(`${w} 40px "${e.family}"`).catch(() => null))));
  const order = { primary: 0, secondary: 1, extra: 2 };
  return [...catalog.values()].map((e) => ({ ...e, weights: e.weights.sort((a, b) => a - b) })).sort((a, b) => order[a.role] - order[b.role]);
}

/** Descrição das fontes para o Claude: família, papel e pesos disponíveis. */
export function fontCatalogText(fonts: FontCatalog) {
  if (!fonts.length) return "(nenhuma fonte cadastrada — use Inter 400/600/800)";
  const role = { primary: "fonte principal", secondary: "fonte secundária", extra: "fonte adicional da marca" };
  return fonts.map((f) => `- "${f.family}" (${role[f.role]}): pesos ${f.weights.map((w) => `${w} ${WEIGHT_NAMES[w] ?? ""}`.trim()).join(", ")}${f.italic ? "; tem itálico" : ""}`).join("\n");
}

// ───────────── Desenho ─────────────

const imageCache = new Map<string, Promise<HTMLImageElement>>();
/**
 * Carrega a imagem como blob local (assim o canvas não fica "contaminado" e dá para exportar e medir cores);
 * se o servidor não permitir, carrega direto (desenha, mas sem medir).
 */
export function loadImage(url: string) {
  if (!imageCache.has(url)) {
    const direct = () => new Promise<HTMLImageElement>((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = url; });
    imageCache.set(url, url.startsWith("data:") || url.startsWith("blob:") ? direct() : fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => new Promise<HTMLImageElement>((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(b); }))
      .catch(direct));
  }
  return imageCache.get(url)!;
}

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function applyShadow(ctx: CanvasRenderingContext2D, l: DesignLayer) {
  if (!l.shadow) return;
  ctx.shadowColor = rgba(l.shadow.color, l.shadow.opacity);
  ctx.shadowBlur = l.shadow.blur; ctx.shadowOffsetX = l.shadow.x; ctx.shadowOffsetY = l.shadow.y;
}
function shapePath(ctx: CanvasRenderingContext2D, l: DesignLayer) {
  ctx.beginPath();
  if (l.type === "ellipse") ctx.ellipse(l.x + l.w / 2, l.y + l.h / 2, l.w / 2, l.h / 2, 0, 0, Math.PI * 2);
  else ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0);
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
    if (l.type === "rect" || l.type === "ellipse") {
      applyShadow(ctx, l);
      if (l.gradient) {
        const a = ((l.gradient.angle - 90) * Math.PI) / 180, cx = l.x + l.w / 2, cy = l.y + l.h / 2;
        const r = (Math.abs(l.w * Math.cos(a)) + Math.abs(l.h * Math.sin(a))) / 2;
        const g = ctx.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        g.addColorStop(0, rgba(l.gradient.from, l.gradient.fromOpacity ?? 1)); g.addColorStop(1, rgba(l.gradient.to, l.gradient.toOpacity ?? 1));
        ctx.fillStyle = g;
      } else ctx.fillStyle = l.fill ?? "#000";
      shapePath(ctx, l);
      ctx.fill();
      if (l.stroke) { ctx.shadowColor = "transparent"; ctx.strokeStyle = l.stroke.color; ctx.lineWidth = l.stroke.width; shapePath(ctx, l); ctx.stroke(); }
    } else if (l.type === "image") {
      const f = files.find((x) => x.id === l.fileId);
      if (f) {
        try {
          const img = await loadImage(f.url);
          const s = l.fit === "contain" ? Math.min(l.w / img.width, l.h / img.height) : Math.max(l.w / img.width, l.h / img.height);
          const w = img.width * s, h = img.height * s;
          if (l.shadow && l.fit === "contain") applyShadow(ctx, l); // sombra acompanha o contorno de logos/recortes
          else if (l.shadow) { applyShadow(ctx, l); ctx.fillStyle = "#000"; ctx.beginPath(); ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0); ctx.fill(); ctx.shadowColor = "transparent"; }
          if (l.fit !== "contain" || l.radius) { ctx.beginPath(); ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0); ctx.clip(); }
          ctx.drawImage(img, l.x + (l.w - w) / 2, l.y + (l.h - h) / 2, w, h);
        } catch { /* imagem indisponível */ }
      }
    } else if (l.type === "text" && l.text) {
      const size = l.fontSize ?? 48;
      const font = `${l.fontStyle === "italic" ? "italic " : ""}${l.fontWeight ?? 600} ${size}px "${l.fontFamily}"`;
      // Garante que o peso/estilo exato esteja carregado antes de desenhar (senão o canvas usa a substituta)
      await document.fonts.load(font).catch(() => null);
      ctx.font = `${font}, "Inter", sans-serif`;
      ctx.letterSpacing = `${l.letterSpacing ?? 0}px`;
      applyShadow(ctx, l);
      ctx.fillStyle = l.color ?? "#111";
      ctx.textBaseline = "top";
      ctx.textAlign = l.align ?? "left";
      const ax = l.align === "center" ? l.x + l.w / 2 : l.align === "right" ? l.x + l.w : l.x;
      wrap(ctx, l.uppercase ? l.text.toLocaleUpperCase("pt-BR") : l.text, l.w).forEach((line, i) => ctx.fillText(line, ax, l.y + i * size * (l.lineHeight ?? 1.15)));
    }
    ctx.restore();
    if (l.id === selectedId) {
      ctx.save(); ctx.strokeStyle = "#0D6E5B"; ctx.lineWidth = 6; ctx.setLineDash([18, 10]); ctx.strokeRect(l.x, l.y, l.w, l.h); ctx.restore();
    }
  }
}

export async function designToPng(d: Design, files: ClientFile[], opts: { type?: "image/png" | "image/jpeg"; maxSide?: number } = {}): Promise<Blob> {
  const c = document.createElement("canvas");
  await drawDesign(c, d, files, null);
  let out = c;
  if (opts.maxSide && Math.max(c.width, c.height) > opts.maxSide) {
    const k = opts.maxSide / Math.max(c.width, c.height);
    out = document.createElement("canvas"); out.width = Math.round(c.width * k); out.height = Math.round(c.height * k);
    out.getContext("2d")!.drawImage(c, 0, 0, out.width, out.height);
  }
  return new Promise((res, rej) => {
    try { out.toBlob((b) => (b ? res(b) : rej(new Error("Falha ao gerar a imagem."))), opts.type ?? "image/png", 0.85); }
    catch { rej(new Error("O navegador bloqueou a exportação por causa de uma imagem externa.")); }
  });
}

/** Qual camada está no ponto (x,y) — a de cima primeiro. */
export function layerAt(d: Design, x: number, y: number) {
  return [...d.layers].reverse().find((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) ?? null;
}
