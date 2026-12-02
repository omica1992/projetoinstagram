import type { ClientFile } from "./model";
import FONT_FILES from "./font-files.json";

/**
 * Motor de artes em HTML/CSS (o mesmo jeito das artes feitas no canvas de Design):
 * o Claude escreve cada peça como um <div> fixo (ex.: 1080×1350) com camadas posicionadas, degradês radiais,
 * máscaras, anéis, sombras que acompanham recortes, SVG próprio e tipografia com pesos misturados.
 *
 * - `sanitizeHtml`: só tags e atributos seguros (sem script, eventos, iframes, links externos).
 * - `resolveHtml`: troca <img data-file="ID"> pelo arquivo do banco do cliente.
 * - `htmlToPng`: desenha via SVG <foreignObject> com fontes e imagens embutidas (sem depender de site externo).
 */

// ───────────── Fontes publicadas com o app (Google Fonts, latin) ─────────────

const FILES = FONT_FILES as string[];
const slug = (family: string) => family.toLowerCase().replace(/\s+/g, "-");
/** Famílias disponíveis e seus pesos/itálicos. */
export const BUNDLED_FONTS: Record<string, { weights: number[]; italic: number[] }> = (() => {
  const out: Record<string, { weights: number[]; italic: number[] }> = {};
  const names: Record<string, string> = {};
  for (const fam of ["Poppins", "Inter", "Montserrat", "Playfair Display", "DM Sans", "Bebas Neue", "Lora", "Raleway", "Manrope", "Plus Jakarta Sans", "Oswald", "Anton", "Archivo Black", "Roboto", "Open Sans", "Lato", "DM Serif Display", "Cormorant Garamond", "Libre Baskerville", "Great Vibes", "Dancing Script"]) names[slug(fam)] = fam;
  for (const f of FILES) {
    const m = f.match(/^(.*)-latin-(\d+)-(normal|italic)\.woff2$/); if (!m) continue;
    const fam = names[m[1]]; if (!fam) continue;
    const e = (out[fam] ??= { weights: [], italic: [] });
    (m[3] === "italic" ? e.italic : e.weights).push(Number(m[2]));
  }
  return out;
})();
const fileFor = (family: string, weight: number, italic: boolean) => {
  const e = BUNDLED_FONTS[family]; if (!e) return null;
  const list = italic && e.italic.length ? e.italic : e.weights;
  const w = list.reduce((a, b) => (Math.abs(b - weight) < Math.abs(a - weight) ? b : a), list[0]);
  return `fonts/${slug(family)}-latin-${w}-${italic && e.italic.length ? "italic" : "normal"}.woff2`;
};

const bundledLoaded = new Set<string>();
/** Registra no documento as fontes publicadas com o app (visualização ao vivo). */
export async function loadBundledFont(family: string) {
  const e = BUNDLED_FONTS[family]; if (!e || bundledLoaded.has(family)) return;
  bundledLoaded.add(family);
  const faces = [...e.weights.map((w) => [w, false] as const), ...e.italic.map((w) => [w, true] as const)];
  await Promise.all(faces.map(async ([w, it]) => {
    try { const f = new FontFace(family, `url(${fileFor(family, w, it)})`, { weight: String(w), style: it ? "italic" : "normal" }); document.fonts.add(await f.load()); } catch { /* arquivo indisponível */ }
  }));
}

// ───────────── Segurança ─────────────

const TAGS = new Set(["div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "small", "br", "ul", "ol", "li", "img", "figure", "section", "header", "footer", "sup", "sub", "mark", "style",
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "pattern", "use", "filter", "fegaussianblur", "feoffset", "feflood", "fecomposite", "femerge", "femergenode", "fedropshadow", "feblend", "fecolormatrix"]);
const SVG_ATTR = /^(viewbox|xmlns|d|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|fx|fy|width|height|points|fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-opacity|opacity|transform|offset|stop-color|stop-opacity|gradientunits|gradienttransform|patternunits|patterncontentunits|clip-path|mask|id|preserveaspectratio|font-family|font-size|font-weight|text-anchor|dominant-baseline|letter-spacing|stddeviation|dx|dy|flood-color|flood-opacity|in|in2|result|operator|mode|values|type|href|xlink:href|filter|clippathunits|maskunits|spreadmethod|style)$/;
const safeUrl = (u: string) => /^(#|\/_blob\/|data:image\/(png|jpe?g|webp|gif);|data:image\/svg\+xml)/i.test(u.trim().replace(/^['"]|['"]$/g, ""));
/** Remove url() que não sejam do próprio app/inline e qualquer expressão perigosa do CSS. */
export function safeCss(css: string) {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "")
    .replace(/url\(\s*([^)]*)\)/gi, (m, u) => (safeUrl(u) ? m : "none"))
    .replace(/javascript:/gi, "");
}

/** Limpa o HTML gerado pelo Claude: só estrutura visual, sem código. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const root = doc.getElementById("__root")!;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      if (!TAGS.has(tag)) { child.remove(); continue; }
      if (tag === "style") { child.textContent = safeCss(child.textContent ?? ""); continue; }
      for (const a of Array.from(child.attributes)) {
        const n = a.name.toLowerCase(), v = a.value;
        const isSvg = child.namespaceURI === "http://www.w3.org/2000/svg";
        if (n.startsWith("on")) { child.removeAttribute(a.name); continue; }
        if (n === "style") { child.setAttribute("style", safeCss(v)); continue; }
        if (n.startsWith("data-") || n === "alt" || n === "class" || n === "aria-hidden" || n === "role") continue;
        if (n === "src" && tag === "img") { if (!safeUrl(v)) child.removeAttribute(a.name); continue; }
        if ((n === "href" || n === "xlink:href") && isSvg) { if (!v.startsWith("#")) child.removeAttribute(a.name); continue; }
        if (isSvg && SVG_ATTR.test(n)) { if (/url\(/i.test(v) && !/url\(\s*#/i.test(v)) child.removeAttribute(a.name); continue; }
        if (n === "id") continue;
        child.removeAttribute(a.name);
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

/** Dá um id estável (data-eid) a cada elemento, para selecionar e editar no estúdio. */
export function tagElements(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const root = doc.getElementById("__root")!;
  let n = 0; const used = new Set<string>();
  root.querySelectorAll("[data-eid]").forEach((el) => used.add(el.getAttribute("data-eid")!));
  root.querySelectorAll("div,span,p,h1,h2,h3,h4,h5,h6,img,svg,li,figure,section,header,footer,strong,em,b,i,small,mark").forEach((el) => {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") return;
    if (el.hasAttribute("data-eid")) return;
    let id; do id = "e" + (++n).toString(36); while (used.has(id));
    used.add(id); el.setAttribute("data-eid", id);
  });
  return root.innerHTML;
}

/** Coloca o endereço do arquivo do banco nas imagens marcadas com data-file. */
export function resolveHtml(html: string, files: ClientFile[]): string {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const root = doc.getElementById("__root")!;
  root.querySelectorAll("img[data-file]").forEach((img) => {
    const f = files.find((x) => x.id === img.getAttribute("data-file"));
    if (f) img.setAttribute("src", f.url); else img.remove();
  });
  return root.innerHTML;
}

// ───────────── Textos ─────────────

/** Blocos de texto da peça (elementos com texto próprio), para conferir com a copy. */
export function htmlTextBlocks(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const root = doc.getElementById("__root")!;
  root.querySelectorAll("style,svg").forEach((n) => n.remove());
  const out: string[] = [];
  const isBlock = (el: Element) => /^(div|p|h[1-6]|li|section|header|footer|figure)$/i.test(el.tagName);
  root.querySelectorAll("div,p,h1,h2,h3,h4,h5,h6,li").forEach((el) => {
    if (Array.from(el.children).some(isBlock)) return; // só o bloco mais interno
    const parts: string[] = [];
    const collect = (n: Node) => { if (n.nodeType === 3) parts.push(n.textContent ?? ""); else if (n.nodeType === 1 && (n as Element).tagName !== "BR") { parts.push(" "); n.childNodes.forEach(collect); parts.push(" "); } else parts.push(" "); };
    el.childNodes.forEach(collect);
    const t = parts.join("").replace(/\s+/g, " ").trim();
    if (t) out.push(t);
  });
  return out;
}

// ───────────── Exportação (PNG) ─────────────

const toDataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });
const dataCache = new Map<string, Promise<string | null>>();
function dataUrlOf(url: string): Promise<string | null> {
  if (url.startsWith("data:")) return Promise.resolve(url);
  if (!dataCache.has(url)) dataCache.set(url, fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? toDataUrl(b) : null)).catch(() => null));
  return dataCache.get(url)!;
}

/** Famílias, pesos e estilos usados no HTML (para embutir só o necessário). */
function usedFaces(html: string): { family: string; weight: number; italic: boolean }[] {
  const out = new Map<string, { family: string; weight: number; italic: boolean }>();
  const doc = new DOMParser().parseFromString(`<div id="__root" style="font-family:Poppins">${html}</div>`, "text/html");
  const fam = (el: Element | null): string => { for (let e = el; e; e = e.parentElement) { const m = (e.getAttribute("style") ?? "").match(/font-family\s*:\s*([^;]+)/i); if (m) return m[1].split(",")[0].trim().replace(/^['"]|['"]$/g, ""); } return "Poppins"; };
  const prop = (el: Element | null, p: string): string | null => { for (let e = el; e; e = e.parentElement) { const m = (e.getAttribute("style") ?? "").match(new RegExp(`${p}\\s*:\\s*([^;]+)`, "i")); if (m) return m[1].trim(); } return null; };
  doc.querySelectorAll("*").forEach((el) => {
    if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())) return;
    const tag = el.tagName.toLowerCase();
    const wRaw = prop(el, "font-weight") ?? (/^(h[1-6]|strong|b)$/.test(tag) ? "700" : "400");
    const weight = wRaw === "bold" ? 700 : wRaw === "normal" ? 400 : Number(wRaw) || 400;
    const italic = /italic/.test(prop(el, "font-style") ?? "") || /^(em|i)$/.test(tag);
    const family = fam(el);
    out.set(`${family}|${weight}|${italic}`, { family, weight, italic });
  });
  return [...out.values()];
}

/** @font-face embutidos: fontes da marca (arquivos do cliente) e as publicadas com o app. */
async function fontCss(html: string, files: ClientFile[]): Promise<string> {
  const rules: string[] = [];
  const brand = files.filter((f) => f.kind === "FONT" && f.fontFamily);
  for (const face of usedFaces(html)) {
    const nf = (x: string) => x.toLowerCase().replace(/family|regular|font/g, "").replace(/[^a-z0-9]/g, "");
    const own = brand.filter((f) => nf(f.fontFamily!) === nf(face.family));
    if (own.length) {
      const pick = own.filter((f) => (f.fontStyle === "italic") === face.italic).sort((a, b) => Math.abs((a.fontWeight ?? 400) - face.weight) - Math.abs((b.fontWeight ?? 400) - face.weight))[0] ?? own[0];
      const data = await dataUrlOf(pick.url);
      if (data) rules.push(`@font-face{font-family:"${face.family}";font-weight:${face.weight};font-style:${face.italic ? "italic" : "normal"};src:url(${data});}`);
      continue;
    }
    const file = fileFor(face.family, face.weight, face.italic);
    if (!file) continue;
    const data = await dataUrlOf(file);
    if (data) rules.push(`@font-face{font-family:"${face.family}";font-weight:${face.weight};font-style:${face.italic ? "italic" : "normal"};src:url(${data}) format("woff2");}`);
  }
  return rules.join("\n");
}

/** Embute imagens (img src e url() em estilos) como data: para o desenho não depender de rede. */
async function inlineImages(html: string): Promise<string> {
  const urls = new Set<string>();
  html.replace(/src="([^"]+)"/g, (_, u) => (urls.add(u), "")).replace(/url\((?:&quot;|["'])?([^)"'&]+)(?:&quot;|["'])?\)/g, (_, u) => (u.startsWith("#") || u.startsWith("data:") ? "" : urls.add(u), ""));
  let out = html;
  for (const u of urls) {
    if (u.startsWith("data:")) continue;
    const d = await dataUrlOf(u);
    out = out.split(u).join(d ?? "");
  }
  return out;
}

/** Monta a peça como SVG (foreignObject) com fontes e imagens embutidas. */
async function htmlSvgUrl(design: { html: string; width: number; height: number }, files: ClientFile[]): Promise<string> {
  const { width, height } = design;
  const body = await inlineImages(resolveHtml(design.html, files));
  const css = await fontCss(design.html, files);
  const doc = document.implementation.createHTMLDocument("");
  const wrap = doc.createElement("div");
  wrap.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  wrap.setAttribute("style", `width:${width}px;height:${height}px;overflow:hidden;position:relative;margin:0;font-family:Poppins,sans-serif;`);
  wrap.innerHTML = `<style>${css}</style>${body}`;
  const xhtml = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return `${s.length}:${h}`; };
const imgCache = new Map<string, Promise<HTMLImageElement>>();
/** A peça desenhada como imagem (com cache), para miniaturas, calendário, feed e exportação. */
export function htmlImage(design: { html: string; width: number; height: number }, files: ClientFile[]): Promise<HTMLImageElement> {
  const key = hash(design.html + "|" + files.map((f) => f.id + f.url).join(","));
  if (!imgCache.has(key)) {
    if (imgCache.size > 80) imgCache.delete(imgCache.keys().next().value!);
    imgCache.set(key, (async () => {
      const img = new Image();
      const loaded = new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("Não foi possível desenhar a arte.")); });
      img.src = await htmlSvgUrl(design, files);
      await loaded;
      await new Promise((r) => setTimeout(r, 30)); // fontes embutidas terminam de aplicar
      return img;
    })().catch((e) => { imgCache.delete(key); throw e; }));
  }
  return imgCache.get(key)!;
}

/** Desenha a peça em PNG/JPEG. `maxSide` reduz para prévias (revisão do Claude). */
export async function htmlToPng(design: { html: string; width: number; height: number }, files: ClientFile[], opts: { type?: "image/png" | "image/jpeg"; maxSide?: number } = {}): Promise<Blob> {
  const { width, height } = design;
  const img = await htmlImage(design, files);
  const scale = opts.maxSide ? Math.min(1, opts.maxSide / Math.max(width, height)) : 1;
  const c = document.createElement("canvas");
  c.width = Math.round(width * scale); c.height = Math.round(height * scale);
  const ctx = c.getContext("2d")!;
  if (opts.type === "image/jpeg") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Exportação recusada pelo navegador."))), opts.type ?? "image/png", 0.9));
}

// Acesso para testes automatizados do motor (sem efeito no uso normal)
(window as unknown as { __mibiaHtml: unknown }).__mibiaHtml = { htmlToPng, sanitizeHtml, htmlTextBlocks, loadBundledFont };
