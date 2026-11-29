import type { Copy, Content } from "./model";
import type { Design, DesignLayer } from "./design";

/**
 * Fidelidade ao texto aprovado, SEM desmontar o layout.
 * `artTextsFor` quebra o texto de cada peça em unidades (uma por linha da copy). `checkCopy` confere as camadas:
 * corrige só paráfrases claras no próprio lugar e devolve o que falta, o que foi inventado e os textos sobrepostos.
 * Nunca empilha camadas nem joga o texto todo numa caixa: quem corrige o que sobrar é o Claude (passo de correção).
 */
export interface PieceText { piece: number; texts: string[]; optional: string[] }

export const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9@#%$ ]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter((w) => w.length > 2);

/** Semelhança por palavras (0–1) em relação ao texto maior — paráfrase só conta se o tamanho for parecido. */
export function similarity(a: string, b: string): number {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return norm(a) === norm(b) ? 1 : 0;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return hit / Math.max(A.size, B.size);
}

/** Linhas da copy que são instrução e não texto de arte (ex.: "logo fivecor", "[foto da equipe]"). */
const isInstruction = (line: string) => /^\s*(logo|logotipo|assinatura|foto|imagem|ícone|icone)\b/i.test(line) || /^\s*\(.*\)\s*$/.test(line);

/** Quebra um bloco em unidades de texto (linhas), sem repetir. */
function units(...blocks: (string | undefined | null)[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    for (const raw of String(b ?? "").split(/\n+/)) {
      const t = raw.trim();
      if (!t || isInstruction(t)) continue;
      if (out.some((u) => norm(u).includes(norm(t)))) continue; // já contido em outra unidade
      for (let i = out.length - 1; i >= 0; i--) if (norm(t).includes(norm(out[i]))) out.splice(i, 1); // esta contém outra
      out.push(t);
    }
  }
  return out;
}

export function artTextsFor(format: Content["format"], copy: Copy, pieces: number): PieceText[] {
  const cta = (copy.cta ?? "").trim();
  if (format === "CAROUSEL") return Array.from({ length: pieces }, (_, i) => {
    const s = copy.slides?.[i];
    return { piece: i, texts: units(s?.title, s?.text), optional: i === pieces - 1 && cta ? [cta] : [] };
  });
  if (format === "STORIES") return Array.from({ length: pieces }, (_, i) => ({ piece: i, texts: units(copy.stories?.[i]?.text), optional: i === pieces - 1 && cta ? [cta] : [] }));
  if (format === "REELS") return [{ piece: 0, texts: units(copy.headline || copy.script?.hook), optional: [] }];
  // Feed/foto: o texto da arte (artText) manda; o título só entra se não estiver dentro dele
  const texts = copy.artText?.trim() ? units(copy.artText, copy.headline && !norm(copy.artText).includes(norm(copy.headline)) ? copy.headline : "") : units(copy.headline);
  return [{ piece: 0, texts, optional: cta ? [cta] : [] }];
}

export function artTextSpec(spec: PieceText[]): string {
  return spec.map((p) => `Peça ${p.piece + 1}: ${p.texts.length ? p.texts.map((t) => `“${t}”`).join(" | ") : "(sem texto obrigatório: só imagem/logo)"}${p.optional.length ? ` — opcional: ${p.optional.map((t) => `“${t}”`).join(" | ")}` : ""}`).join("\n");
}

export interface CopyIssues { piece: number; missing: string[]; invented: string[]; overlaps: string[]; repeated: string[] }
export interface CopyCheck { fixed: number; issues: CopyIssues[] }

const area = (l: DesignLayer) => Math.max(0, l.w) * Math.max(0, l.h);
function overlap(a: DesignLayer, b: DesignLayer) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, Math.min(area(a), area(b))) : 0;
}

/** Confere textos e sobreposições. Só altera o texto de uma camada quando é a mesma frase com pequenas diferenças. */
export function checkCopy(designs: Design[], spec: PieceText[], extras: string[] = []): { designs: Design[]; check: CopyCheck } {
  const check: CopyCheck = { fixed: 0, issues: [] };
  const out = designs.map((d, i) => {
    const p = spec[i]; if (!p) return d;
    const allowed = [...p.texts, ...p.optional, ...extras.filter(Boolean)];
    const joined = norm(allowed.join(" "));
    const vocab = new Set(words(allowed.join(" ")));
    const invented: string[] = [];
    const layers = d.layers.map((l) => {
      if (l.type !== "text" || !l.text?.trim()) return l;
      const t = l.text.trim(), nt = norm(t);
      if (!nt || joined.includes(nt)) return l; // trecho exato (pode estar quebrado em várias camadas)
      // Paráfrase da mesma frase (tamanho parecido): troca pelo texto aprovado, mantendo estilo e posição
      let best = "", score = 0;
      for (const u of allowed) { const s = similarity(t, u); if (s > score) { score = s; best = u; } }
      const ratio = best ? nt.length / Math.max(1, norm(best).length) : 0;
      if (score >= 0.7 && ratio > 0.6 && ratio < 1.5) { check.fixed++; return { ...l, text: l.uppercase || t === t.toUpperCase() ? best.toUpperCase() : best }; }
      const ws = words(t); const out = ws.filter((w) => !vocab.has(w)).length;
      if (ws.length && out / ws.length > 0.4) invented.push(t);
      return l;
    });
    const all = norm(layers.filter((l) => l.type === "text").map((l) => l.text ?? "").join(" "));
    const missing = p.texts.filter((u) => !all.includes(norm(u)));
    const texts = layers.filter((l) => l.type === "text" && l.text?.trim());
    const overlaps: string[] = [];
    for (let a = 0; a < texts.length; a++) for (let b = a + 1; b < texts.length; b++) if (overlap(texts[a], texts[b]) > 0.15) overlaps.push(`“${texts[a].text!.slice(0, 30)}” × “${texts[b].text!.slice(0, 30)}”`);
    // Mesmo texto repetido em duas camadas (ex.: o bloco inteiro e os pedaços dele)
    const repeated: string[] = [];
    for (let a = 0; a < texts.length; a++) for (let b = 0; b < texts.length; b++) {
      if (a === b) continue;
      const na = norm(texts[a].text!), nb = norm(texts[b].text!);
      if (nb.length >= 12 && na.length > nb.length && na.includes(nb) && !repeated.includes(texts[a].text!.slice(0, 60))) repeated.push(texts[a].text!.slice(0, 60));
    }
    if (missing.length || invented.length || overlaps.length || repeated.length) check.issues.push({ piece: i, missing, invented, overlaps, repeated });
    return { ...d, layers };
  });
  return { designs: out, check };
}

/** Lista para o passo de correção do Claude. */
export function issuesText(issues: CopyIssues[]): string {
  return issues.map((x) => [
    `Peça ${x.piece + 1}:`,
    x.missing.length ? `  - FALTA (incluir exatamente, na hierarquia certa): ${x.missing.map((t) => `“${t}”`).join(" | ")}` : "",
    x.invented.length ? `  - NÃO ESTÁ NA COPY (remover ou trocar pelo texto aprovado): ${x.invented.map((t) => `“${t.slice(0, 80)}”`).join(" | ")}` : "",
    x.repeated.length ? `  - TEXTO REPETIDO (a camada repete trechos de outras; remova a duplicata): ${x.repeated.map((t) => `“${t}”`).join(" | ")}` : "",
    x.overlaps.length ? `  - TEXTOS SOBREPOSTOS (reposicionar/redimensionar): ${x.overlaps.join("; ")}` : "",
  ].filter(Boolean).join("\n")).join("\n");
}

export function copyCheckSummary(c: CopyCheck): string {
  const parts: string[] = [];
  if (c.fixed) parts.push(`${c.fixed} texto(s) ajustado(s) para ficar igual à copy`);
  const missing = c.issues.flatMap((x) => x.missing), invented = c.issues.flatMap((x) => x.invented), ov = c.issues.reduce((n, x) => n + x.overlaps.length, 0);
  if (missing.length) parts.push(`confira: faltou ${missing.map((t) => `“${t.slice(0, 40)}”`).join(", ")}`);
  if (invented.length) parts.push(`texto fora da copy: ${invented.map((t) => `“${t.slice(0, 40)}”`).join(", ")}`);
  if (ov) parts.push(`${ov} sobreposição(ões) de texto`);
  const rep = c.issues.reduce((n, x) => n + x.repeated.length, 0);
  if (rep) parts.push(`${rep} texto(s) repetido(s)`);
  return parts.join("; ");
}
