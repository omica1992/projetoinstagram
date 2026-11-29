import { htmlImage, sanitizeHtml, tagElements } from "./html-design";
import type { Brand, ClientFile, Format } from "./model";
import { metaFromName, readFontMeta, WEIGHT_NAMES, type FontMeta } from "./fonts";
import { ICONS } from "./icons";

/**
 * Designs editáveis (seção 6.5): cada peça é um conjunto de camadas (texto, forma, imagem, logo),
 * nunca uma imagem achatada. O Claude monta as camadas; a pessoa edita; a exportação gera o PNG.
 */
export interface DesignLayer {
  id: string;
  type: "text" | "rect" | "ellipse" | "image" | "icon";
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
  // ícone (biblioteca Lucide): nome, cor do traço e espessura
  icon?: string; strokeWidth?: number;
}
export interface Design {
  id: string; name: string; width: number; height: number; background: string; layers: DesignLayer[];
  /** Arte em HTML/CSS (motor novo): quando existe, é ela que vale; `layers` fica vazio. */
  html?: string;
}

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
  if (typeof raw.html === "string" && raw.html.trim()) {
    return { id: typeof raw.id === "string" && raw.id ? raw.id : `d${idx}`, name: String(raw.name ?? `Peça ${idx + 1}`).slice(0, 80), width, height, background: typeof raw.background === "string" && HEX.test(raw.background) ? raw.background.toUpperCase() : "#FFFFFF", layers: [], html: tagElements(sanitizeHtml(raw.html)) };
  }
  const fileIds = new Set(files.map((f) => f.id));
  const fallbackColor = brand.colors?.find((c) => c.role === "primary")?.hex ?? "#222222";
  const color = (c: unknown, d: string) => (typeof c === "string" && HEX.test(c) ? c.toUpperCase() : d);
  const layers = (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 30).flatMap((l, i): DesignLayer[] => {
    if (!l || typeof l !== "object") return [];
    const type = l.type === "text" || l.type === "rect" || l.type === "ellipse" || l.type === "image" || l.type === "icon" ? l.type : null;
    if (type === "icon" && (!l.icon || !ICONS[l.icon])) return []; // só ícones da biblioteca
    if (!type) return [];
    if (type === "image" && (!l.fileId || !fileIds.has(l.fileId))) return []; // nunca inventar imagem
    const sh = l.shadow && typeof l.shadow === "object" ? { color: color(l.shadow.color, "#000000"), blur: clamp(l.shadow.blur, 0, 120, 30), x: clamp(l.shadow.x, -80, 80, 0), y: clamp(l.shadow.y, -80, 80, 12), opacity: clamp(l.shadow.opacity, 0, 1, 0.35) } : null;
    const base: DesignLayer = {
      shadow: sh,
      id: `l${i}`, type, name: String(l.name ?? type).slice(0, 40),
      x: clamp(l.x, -width, width * 2, 0), y: clamp(l.y, -height, height * 2, 0),
      w: clamp(l.w, 1, width * 2, width), h: clamp(l.h, 1, height * 2, 100), opacity: clamp(l.opacity, 0, 1, 1),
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
      const st = l.stroke && typeof l.stroke === "object" ? { color: color(l.stroke.color, fallbackColor), width: clamp(l.stroke.width, 0.5, 40, 4) } : null;
      return [{ ...base, fill: color(l.fill, fallbackColor), radius: clamp(l.radius, 0, 600, 0), gradient: g, stroke: st }];
    }
    if (type === "icon") return [{ ...base, icon: l.icon, color: color(l.color, fallbackColor), strokeWidth: clamp(l.strokeWidth, 0.5, 4, 2) }];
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

const trimCache = new WeakMap<HTMLImageElement, { x: number; y: number; w: number; h: number }>();
/** Área visível (sem a margem transparente) de um PNG — logos exportados em quadrados grandes ficam no tamanho certo. */
export function visibleBox(img: HTMLImageElement) {
  const hit = trimCache.get(img); if (hit) return hit;
  const full = { x: 0, y: 0, w: img.width, h: img.height };
  try {
    const sc = Math.min(1, 400 / Math.max(img.width, img.height));
    const cw = Math.max(1, Math.round(img.width * sc)), ch = Math.max(1, Math.round(img.height * sc));
    const c = document.createElement("canvas"); c.width = cw; c.height = ch;
    const g = c.getContext("2d")!; g.drawImage(img, 0, 0, cw, ch);
    const d = g.getImageData(0, 0, cw, ch).data;
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (d[(y * cw + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const box = x1 < 0 ? full : { x: x0 / sc, y: y0 / sc, w: (x1 - x0 + 1) / sc, h: (y1 - y0 + 1) / sc };
    // Só recorta quando a margem é relevante (> 8% de cada lado em média)
    const res = box.w * box.h < img.width * img.height * 0.7 ? box : full;
    trimCache.set(img, res); return res;
  } catch { trimCache.set(img, full); return full; }
}

const iconCache = new Map<string, Promise<HTMLImageElement>>();
/** Ícone vetorial como imagem (SVG com a cor e a espessura pedidas), nítido em qualquer tamanho. */
export function iconImage(name: string, color: string, stroke: number) {
  const key = `${name}|${color}|${stroke}`;
  if (!iconCache.has(key)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name].svg}</svg>`;
    iconCache.set(key, new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); }));
  }
  return iconCache.get(key)!;
}

/** Fontes do Google oferecidas no editor além das da identidade visual. */
export const EXTRA_FONTS = ["Inter", "Montserrat", "Poppins", "Raleway", "DM Sans", "Manrope", "Plus Jakarta Sans", "Roboto", "Open Sans", "Lato",
  "Playfair Display", "Cormorant Garamond", "Lora", "Libre Baskerville", "DM Serif Display", "Bebas Neue", "Oswald", "Anton", "Archivo Black", "Great Vibes", "Dancing Script"];
const googleLoaded = new Set<string>();
/** Carrega uma fonte do Google Fonts (todos os pesos que existirem) para usar no design. */
export async function loadGoogleFont(family: string) {
  if (googleLoaded.has(family)) return;
  googleLoaded.add(family);
  const fam = encodeURIComponent(family).replace(/%20/g, "+");
  await Promise.all([100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => new Promise<void>((res) => {
    const link = document.createElement("link");
    link.rel = "stylesheet"; link.href = `https://fonts.googleapis.com/css2?family=${fam}:wght@${w}&display=swap`;
    link.onload = () => res(); link.onerror = () => res(); setTimeout(res, 4000);
    document.head.appendChild(link);
  })));
}
/** Pesos disponíveis de uma família já carregada. */
export function loadedWeights(family: string) {
  const ws = new Set<number>();
  document.fonts.forEach((f) => { if (f.family.replace(/["']/g, "").toLowerCase() === family.toLowerCase()) { const w = Number(f.weight); if (w) ws.add(w); } });
  return [...ws].sort((a, b) => a - b);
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
  if (d.html) {
    // Arte em HTML/CSS: desenhada pelo navegador (fontes e imagens embutidas)
    try {
      const img = await htmlImage({ html: d.html, width: d.width, height: d.height }, files);
      canvas.width = d.width; canvas.height = d.height;
      canvas.getContext("2d")!.drawImage(img, 0, 0, d.width, d.height);
    } catch { canvas.width = d.width; canvas.height = d.height; const g = canvas.getContext("2d")!; g.fillStyle = d.background; g.fillRect(0, 0, d.width, d.height); }
    return;
  }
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
          const src = l.fit === "contain" && /png|webp|gif/.test(f.mimeType ?? "") ? visibleBox(img) : { x: 0, y: 0, w: img.width, h: img.height };
          const s = l.fit === "contain" ? Math.min(l.w / src.w, l.h / src.h) : Math.max(l.w / img.width, l.h / img.height);
          const w = src.w * s, h = src.h * s;
          if (l.shadow && l.fit === "contain") applyShadow(ctx, l); // sombra acompanha o contorno de logos/recortes
          else if (l.shadow) { applyShadow(ctx, l); ctx.fillStyle = "#000"; ctx.beginPath(); ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0); ctx.fill(); ctx.shadowColor = "transparent"; }
          if (l.fit !== "contain" || l.radius) { ctx.beginPath(); ctx.roundRect(l.x, l.y, l.w, l.h, l.radius ?? 0); ctx.clip(); }
          if (l.fit === "contain") ctx.drawImage(img, src.x, src.y, src.w, src.h, l.x + (l.w - w) / 2, l.y + (l.h - h) / 2, w, h);
          else ctx.drawImage(img, l.x + (l.w - w) / 2, l.y + (l.h - h) / 2, w, h);
        } catch { /* imagem indisponível */ }
      }
    } else if (l.type === "icon" && l.icon && ICONS[l.icon]) {
      try {
        const img = await iconImage(l.icon, l.color ?? "#000000", l.strokeWidth ?? 2);
        applyShadow(ctx, l);
        const side = Math.min(l.w, l.h);
        ctx.drawImage(img, l.x + (l.w - side) / 2, l.y + (l.h - side) / 2, side, side);
      } catch { /* ícone indisponível */ }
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
