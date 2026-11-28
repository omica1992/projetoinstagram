import type { Copy, Content } from "./model";
import type { Design, DesignLayer } from "./design";

/**
 * Fidelidade ao texto aprovado: o design só pode usar os textos da copy (e o que o briefing permite).
 * `artTextsFor` diz o texto de cada peça; `enforceCopy` confere as camadas de texto que o Claude devolveu:
 * corrige paráfrases para o texto exato, remove frases inventadas e repõe o que faltou.
 */
export interface PieceText { piece: number; texts: string[] }

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9@#%$ ]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length > 2));

/** Semelhança por palavras (0–1), olhando o lado menor — tolera quebra do texto em duas camadas. */
export function similarity(a: string, b: string): number {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return norm(a) === norm(b) ? 1 : 0;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}

export function artTextsFor(format: Content["format"], copy: Copy, pieces: number): PieceText[] {
  const clean = (xs: (string | undefined | null)[]) => xs.map((x) => (x ?? "").trim()).filter(Boolean);
  if (format === "CAROUSEL") return Array.from({ length: pieces }, (_, i) => {
    const s = copy.slides?.[i];
    return { piece: i, texts: clean([s?.title, s?.text, i === pieces - 1 ? copy.cta : undefined]) };
  });
  if (format === "STORIES") return Array.from({ length: pieces }, (_, i) => ({ piece: i, texts: clean([copy.stories?.[i]?.text, i === pieces - 1 ? copy.cta : undefined]) }));
  if (format === "REELS") return [{ piece: 0, texts: clean([copy.headline || copy.script?.hook]) }];
  return [{ piece: 0, texts: clean([copy.headline, copy.artText, copy.cta]) }];
}

export function artTextSpec(spec: PieceText[]): string {
  return spec.map((p) => `Peça ${p.piece + 1}: ${p.texts.length ? p.texts.map((t) => `“${t}”`).join(" | ") : "(sem texto obrigatório: só imagem/logo)"}`).join("\n");
}

export interface CopyCheck { fixed: number; removed: string[]; added: string[] }

/** Confere e corrige os textos das peças. `extras` = textos sempre permitidos (nome do cliente, @, site, telefone). */
export function enforceCopy(designs: Design[], spec: PieceText[], extras: string[] = []): { designs: Design[]; check: CopyCheck } {
  const check: CopyCheck = { fixed: 0, removed: [], added: [] };
  const out = designs.map((d, i) => {
    const required = spec[i]?.texts ?? [];
    if (!required.length && !spec[i]) return d;
    const used = new Set<number>();
    const layers: DesignLayer[] = [];
    const partials = new Map<number, number[]>(); // obrigatório → camadas com pedaços dele
    const slots: { at: number; layer: DesignLayer }[] = [];
    for (const l of d.layers) {
      if (l.type !== "text" || !l.text?.trim()) { layers.push(l); continue; }
      const t = l.text.trim();
      if (extras.some((x) => x && similarity(t, x) >= 0.8)) { layers.push(l); continue; }
      // Texto que é parte exata de um obrigatório (quebrado em duas camadas): mantém
      const part = required.findIndex((r) => norm(r).includes(norm(t)) && norm(t).length >= 3);
      if (part >= 0) { used.add(part); partials.set(part, [...(partials.get(part) ?? []), layers.length]); layers.push(l); continue; }
      let best = -1, score = 0;
      required.forEach((r, k) => { const s = similarity(t, r); if (s > score) { score = s; best = k; } });
      if (best >= 0 && score >= 0.5) {
        used.add(best);
        if (norm(t) !== norm(required[best])) check.fixed++;
        layers.push({ ...l, text: required[best] });
      } else {
        // Frase inventada pelo modelo: o lugar dela (posição e estilo) fica reservado para um texto da copy que faltar
        slots.push({ at: layers.length, layer: l });
        layers.push(l);
      }
    }
    // Pedaços que não cobrem o texto inteiro (frase cortada): a primeira camada recebe o texto completo
    const drop = new Set<number>();
    for (const [k, idxs] of partials) {
      const covered = idxs.reduce((n, j) => n + norm(layers[j].text ?? "").length, 0);
      if (covered >= norm(required[k]).length * 0.9) continue;
      layers[idxs[0]] = { ...layers[idxs[0]], text: required[k] };
      idxs.slice(1).forEach((j) => drop.add(j));
      check.fixed++;
    }
    // Textos da copy que faltaram ocupam primeiro os lugares das frases inventadas (do maior para o menor)
    const missing = required.map((r, k) => ({ r, k })).filter(({ r, k }) => !used.has(k) && !layers.some((l, j) => l.type === "text" && !slots.some((x) => x.at === j) && norm(l.text ?? "").includes(norm(r))));
    const bySize = [...slots].sort((a, b) => (b.layer.fontSize ?? 0) - (a.layer.fontSize ?? 0));
    for (const m of [...missing]) {
      const slot = bySize.shift(); if (!slot) break;
      layers[slot.at] = { ...slot.layer, text: m.r };
      used.add(m.k); check.fixed++;
    }
    for (const sl of bySize) { drop.add(sl.at); check.removed.push(sl.layer.text ?? ""); }
    if (drop.size) { const keep = layers.filter((_, j) => !drop.has(j)); layers.length = 0; layers.push(...keep); }
    // Repõe os textos obrigatórios que ainda ficaram de fora, no estilo do menor texto da peça
    const texts = layers.filter((l) => l.type === "text");
    const base = [...texts].sort((a, b) => (a.fontSize ?? 40) - (b.fontSize ?? 40))[0];
    let y = Math.max(0, ...texts.map((l) => l.y + l.h)) + 24;
    required.forEach((r, k) => {
      if (used.has(k) || layers.some((l) => l.type === "text" && norm(l.text ?? "").includes(norm(r)))) return;
      const size = texts.length === 1 ? Math.max(34, Math.round((base?.fontSize ?? 88) * 0.45)) : base?.fontSize ?? 44;
      const h = Math.ceil(size * 1.35 * Math.max(1, Math.ceil(r.length / Math.max(8, (d.width - 160) / (size * 0.55)))));
      if (y + h > d.height - 40) y = Math.max(40, d.height - 40 - h);
      layers.push({ id: `txt-${i}-${k}`, type: "text", name: "Texto da copy", text: r, x: base?.x ?? 80, y, w: base?.w ?? d.width - 160, h, fontFamily: base?.fontFamily, fontSize: size, fontWeight: texts.length === 1 ? 400 : base?.fontWeight ?? 500, color: base?.color ?? "#FFFFFF", align: base?.align ?? "left", lineHeight: 1.3 });
      y += h + 16;
      check.added.push(r);
    });
    return { ...d, layers };
  });
  return { designs: out, check };
}

export function copyCheckSummary(c: CopyCheck): string {
  const parts: string[] = [];
  if (c.fixed) parts.push(`${c.fixed} texto(s) ajustado(s) para ficar igual à copy`);
  if (c.removed.length) parts.push(`removido texto que não estava na copy: ${c.removed.map((t) => `“${t.slice(0, 40)}”`).join(", ")}`);
  if (c.added.length) parts.push(`reposto texto da copy que faltava: ${c.added.map((t) => `“${t.slice(0, 40)}”`).join(", ")} — confira a posição`);
  return parts.join("; ");
}
