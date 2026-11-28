import { loadImage, type Design, type DesignLayer, type FontCatalog } from "./design";
import type { Brand, ClientFile } from "./model";

/**
 * Checagem de qualidade do design (contraste, legibilidade, margens, hierarquia) com correção automática.
 * Roda depois de cada geração e no editor — o Claude cria, o sistema garante o básico de um design profissional.
 */

export interface Tone { lum: number; transparent: boolean; known: boolean }

/** Luminância relativa (WCAG) de uma cor HEX. */
export function lumHex(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}
export const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const toneCache = new Map<string, Promise<Tone>>();
/** Tom médio de uma imagem (só pixels visíveis) e se ela tem fundo transparente — ex.: logo preto em PNG. */
export function imageTone(file: Pick<ClientFile, "url" | "title" | "aiDescription">): Promise<Tone> {
  if (!toneCache.has(file.url)) {
    toneCache.set(file.url, loadImage(file.url).then((img) => {
      const c = document.createElement("canvas"); c.width = 48; c.height = 48;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, 48, 48);
      const px = ctx.getImageData(0, 0, 48, 48).data;
      let sum = 0, n = 0, clear = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 40) { clear++; continue; }
        const h = "#" + [px[i], px[i + 1], px[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("");
        sum += lumHex(h); n++;
      }
      return { lum: n ? sum / n : 0.5, transparent: clear / (48 * 48) > 0.15, known: true };
    }).catch(() => guessTone(file)));
  }
  return toneCache.get(file.url)!;
}
/** Sem acesso aos pixels: deduz pelo nome/descrição ("logo-preta", "versão branca", "negativo"). */
function guessTone(f: Pick<ClientFile, "title" | "aiDescription">): Tone {
  const t = `${f.title} ${f.aiDescription ?? ""}`.toLowerCase();
  if (/(branc|white|negativ|clar|light)/.test(t)) return { lum: 0.9, transparent: true, known: true };
  if (/(pret|black|escur|dark|positiv)/.test(t)) return { lum: 0.03, transparent: true, known: true };
  return { lum: 0.5, transparent: false, known: false };
}

export function toneLabel(t: Tone) {
  if (!t.known) return "";
  const kind = t.lum < 0.25 ? "ESCURO(A)" : t.lum > 0.6 ? "CLARO(A)" : "de tom médio";
  const use = t.lum < 0.25 ? "use só sobre fundos claros" : t.lum > 0.6 ? "use só sobre fundos escuros ou fotos escurecidas" : "precisa de fundo bem claro ou bem escuro";
  return `${kind}${t.transparent ? ", fundo transparente" : ""} — ${use}`;
}

export async function tonesFor(files: ClientFile[]) {
  const out = new Map<string, Tone>();
  await Promise.all(files.map(async (f) => out.set(f.id, await imageTone(f))));
  return out;
}

/** Luminância do que está atrás do ponto (x,y), olhando as camadas abaixo de `below`. */
function lumBehind(d: Design, below: number, x: number, y: number, tones: Map<string, Tone>): number {
  for (let i = below - 1; i >= 0; i--) {
    const l = d.layers[i];
    if (l.type === "text") continue;
    if (x < l.x || x > l.x + l.w || y < l.y || y > l.y + l.h) continue;
    if (l.type === "image") {
      const t = l.fileId ? tones.get(l.fileId) : undefined;
      if (t?.transparent) continue; // logo/recorte: olha o que está atrás
      return t?.lum ?? 0.3;
    }
    const op = l.opacity ?? 1;
    let own = lumHex(l.fill ?? "#000000");
    if (l.gradient) {
      // posição relativa dentro do degradê
      const a = ((l.gradient.angle - 90) * Math.PI) / 180;
      const t = Math.min(1, Math.max(0, 0.5 + (((x - (l.x + l.w / 2)) * Math.cos(a) + (y - (l.y + l.h / 2)) * Math.sin(a)) / Math.max(1, Math.abs(l.w * Math.cos(a)) + Math.abs(l.h * Math.sin(a))))));
      const gOp = (l.gradient.fromOpacity ?? 1) * (1 - t) + (l.gradient.toOpacity ?? 1) * t;
      own = lumHex(l.gradient.from) * (1 - t) + lumHex(l.gradient.to) * t;
      const effective = op * gOp;
      if (effective < 0.98) return own * effective + lumBehind(d, i, x, y, tones) * (1 - effective);
      return own;
    }
    if (op < 0.98) return own * op + lumBehind(d, i, x, y, tones) * (1 - op);
    return own;
  }
  return lumHex(d.background);
}

/** Pior contraste entre uma luminância e o fundo em 9 pontos da caixa. */
function worstContrast(d: Design, idx: number, lum: number, tones: Map<string, Tone>, box = d.layers[idx]) {
  let worst = 21;
  for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.15, 0.5, 0.85]) {
    worst = Math.min(worst, contrast(lum, lumBehind(d, idx, box.x + box.w * fx, box.y + box.h * fy, tones)));
  }
  return worst;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Altura real do texto quebrado em linhas dentro da largura da camada. */
export function textHeight(l: DesignLayer) {
  measureCtx ??= document.createElement("canvas").getContext("2d")!;
  const ctx = measureCtx;
  const size = l.fontSize ?? 48;
  ctx.font = `${l.fontStyle === "italic" ? "italic " : ""}${l.fontWeight ?? 600} ${size}px "${l.fontFamily}", "Inter", sans-serif`;
  ctx.letterSpacing = `${l.letterSpacing ?? 0}px`;
  const text = l.uppercase ? (l.text ?? "").toLocaleUpperCase("pt-BR") : l.text ?? "";
  let lines = 0, widest = 0;
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const test = line ? line + " " + word : word;
      if (ctx.measureText(test).width > l.w && line) { lines++; widest = Math.max(widest, ctx.measureText(line).width); line = word; } else line = test;
    }
    lines++; widest = Math.max(widest, ctx.measureText(line).width);
  }
  return { height: size * (l.lineHeight ?? 1.15) * (lines - 1) + size, lines, widest };
}

export interface QualityIssue { layerId?: string; severity: "erro" | "atenção"; message: string; fixable: boolean }

const SAFE = 64;

/** Verifica e (se `fix`) corrige: contraste de textos e logos, texto estourando a caixa, margens, excesso de famílias. */
export function checkDesign(d: Design, opts: { files: ClientFile[]; tones: Map<string, Tone>; brand: Brand; fonts: FontCatalog; fix?: boolean }): { design: Design; issues: QualityIssue[] } {
  const { files, tones, brand, fix } = opts;
  const issues: QualityIssue[] = [];
  let layers = d.layers.map((l) => ({ ...l }));
  const cur = () => ({ ...d, layers });
  const palette = Array.from(new Set([...(brand.colors ?? []).map((c) => c.hex.toUpperCase()), "#FFFFFF", "#111111"]));
  const logos = files.filter((f) => f.kind === "LOGO");

  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    // ── texto: contraste (WCAG: 4,5 para texto comum, 3 para título grande)
    if (l.type === "text" && l.text?.trim()) {
      const need = (l.fontSize ?? 48) >= 48 ? 3.2 : 4.5;
      // texto estourando a caixa: diminui a fonte até caber (preserva a hierarquia: no máximo 35% menor)
      let m = textHeight(l);
      if (m.height > l.h * 1.08 || m.widest > l.w * 1.02) {
        issues.push({ layerId: l.id, severity: "atenção", message: `"${l.name}": o texto não cabe na caixa`, fixable: true });
        if (fix) {
          const min = Math.max(24, (l.fontSize ?? 48) * 0.65);
          while ((m.height > l.h * 1.05 || m.widest > l.w) && (l.fontSize ?? 48) > min) { l.fontSize = Math.round((l.fontSize ?? 48) * 0.94); m = textHeight(l); }
          if (m.height > l.h) l.h = Math.ceil(m.height + 8);
        }
      }
      // margens de segurança
      if (l.x < SAFE - 4 || l.y < SAFE - 4 || l.x + l.w > d.width - SAFE + 4 || l.y + l.h > d.height - SAFE + 4) {
        issues.push({ layerId: l.id, severity: "atenção", message: `"${l.name}": texto fora da margem de segurança`, fixable: true });
        if (fix) {
          l.x = Math.max(SAFE, l.x); l.y = Math.max(SAFE, l.y);
          l.w = Math.min(l.w, d.width - SAFE - l.x); if (l.y + l.h > d.height - SAFE) l.y = Math.max(SAFE, d.height - SAFE - l.h);
        }
      }
      const c = worstContrast(cur(), i, lumHex(l.color ?? "#111111"), tones);
      if (c < need) {
        issues.push({ layerId: l.id, severity: "erro", message: `"${l.name}": pouco contraste com o fundo (${c.toFixed(1)}:1)`, fixable: true });
        if (fix) {
          const best = palette.map((h) => ({ h, c: worstContrast(cur(), i, lumHex(h), tones) })).sort((a, b) => b.c - a.c);
          const brandOk = best.find((x) => x.c >= need && x.h !== "#FFFFFF" && x.h !== "#111111");
          l.color = (brandOk ?? best[0]).h;
          // nem a melhor cor resolve (foto com muita variação): sombra suave para destacar
          if ((brandOk ?? best[0]).c < need) l.shadow = { color: lumHex(l.color) > 0.5 ? "#000000" : "#FFFFFF", blur: 24, x: 0, y: 4, opacity: 0.55 };
        }
      }
    }
    // ── ícone: contraste da cor do traço com o fundo
    if (l.type === "icon") {
      const c = worstContrast(cur(), i, lumHex(l.color ?? "#000000"), tones);
      if (c < 3) {
        issues.push({ layerId: l.id, severity: "erro", message: `"${l.name}": ícone com pouco contraste (${c.toFixed(1)}:1)`, fixable: true });
        if (fix) l.color = palette.map((h) => ({ h, c: worstContrast(cur(), i, lumHex(h), tones) })).sort((a, b) => b.c - a.c)[0].h;
      }
    }
    // ── logo / recorte: contraste com o que está atrás
    if (l.type === "image" && l.fileId) {
      const t = tones.get(l.fileId);
      const f = files.find((x) => x.id === l.fileId);
      if (t?.known && t.transparent) {
        const c = worstContrast(cur(), i, t.lum, tones);
        if (c < 2.2) {
          issues.push({ layerId: l.id, severity: "erro", message: `"${l.name}": ${f?.kind === "LOGO" ? "logo" : "imagem"} sem contraste com o fundo (${t.lum < 0.25 ? "escuro sobre escuro" : t.lum > 0.6 ? "claro sobre claro" : "tom parecido"})`, fixable: true });
          if (fix) {
            // 1º: outra versão do logo que contraste melhor
            const alt = logos.filter((x) => x.id !== l.fileId).map((x) => ({ x, c: tones.get(x.id) ? worstContrast(cur(), i, tones.get(x.id)!.lum, tones) : 0 })).sort((a, b) => b.c - a.c)[0];
            if (alt && alt.c >= 3) l.fileId = alt.x.id;
            else {
              // 2º: placa discreta atrás do logo, na cor da paleta que mais contrasta
              const plate = palette.map((h) => ({ h, c: contrast(t.lum, lumHex(h)) })).sort((a, b) => b.c - a.c)[0];
              const pad = Math.round(Math.min(l.w, l.h) * 0.18);
              layers.splice(i, 0, { id: l.id + "-placa", type: "rect", name: "Fundo do logo", x: l.x - pad, y: l.y - pad, w: l.w + pad * 2, h: l.h + pad * 2, fill: plate.h, radius: Math.round(Math.min(l.w, l.h) * 0.2), opacity: 1 });
              i++;
            }
          }
        }
      }
    }
  }
  const families = new Set(layers.filter((l) => l.type === "text").map((l) => l.fontFamily));
  if (families.size > 2) issues.push({ severity: "atenção", message: `${families.size} famílias de fonte na mesma peça (o ideal é até 2)`, fixable: false });
  const sizes = layers.filter((l) => l.type === "text" && l.text?.trim()).map((l) => l.fontSize ?? 48).sort((a, b) => b - a);
  if (sizes.length >= 2 && sizes[0] / sizes[sizes.length - 1] < 1.4) issues.push({ severity: "atenção", message: "Pouca diferença de tamanho entre título e texto: a hierarquia fica fraca", fixable: false });
  return { design: fix ? cur() : d, issues: fix ? checkDesign(cur(), { ...opts, fix: false }).issues : issues };
}
