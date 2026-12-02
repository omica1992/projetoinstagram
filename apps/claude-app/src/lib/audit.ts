import type { ClientKnowledge } from "./ai";
import type { Design, FontCatalog } from "./design";
import { BUNDLED_FONTS, loadBundledFont, resolveHtml } from "./html-design";
import type { ClientFile, Preference } from "./model";
import type { Platform, SampleFn } from "./platform";

/**
 * Auditoria objetiva das artes (medida no navegador, não opinião) e memória de lições.
 *
 * - `auditHtml`: desenha cada peça num contêiner escondido, com as fontes reais, e mede: texto fora da área,
 *   texto cortado na própria caixa, textos sobrepostos, texto colado na borda, fonte que não carregou, foto inexistente.
 * - `recordLessons`: transforma problemas encontrados em regras curtas e guarda na memória do cliente
 *   (Aprendizados, origem "auditoria") e na memória da agência (regras gerais), reforçando as que se repetem.
 */

export interface AuditIssue { piece: number; kind: "fora" | "cortado" | "sobreposto" | "margem" | "fonte" | "foto"; text: string }

export const normFamily = (s: string) => s.toLowerCase().replace(/family|regular|font/g, "").replace(/[^a-z0-9]/g, "");

/** Famílias que existem de verdade: as da marca (arquivos) e as publicadas com o app. */
export function knownFamilies(fonts: FontCatalog): string[] {
  return [...fonts.map((f) => f.family), ...Object.keys(BUNDLED_FONTS)];
}

/** Troca nomes aproximados ("Hando Family", "hando") pelo nome exato da família e garante uma fonte reserva sem serifa. */
export function fixFontFamilies(html: string, fonts: FontCatalog): string {
  const known = knownFamilies(fonts);
  return html.replace(/font-family\s*:\s*([^;"]+)/gi, (_, list: string) => {
    const names = list.split(",").map((x) => x.trim().replace(/^['"]|['"]$/g, "").replace(/&quot;/g, "")).filter(Boolean);
    const mapped = names.map((n) => known.find((k) => normFamily(k) === normFamily(n)) ?? known.find((k) => normFamily(n).startsWith(normFamily(k)) && normFamily(k).length >= 3) ?? n);
    const generic = mapped.some((n) => /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(n));
    const out = [...new Set(mapped)].map((n) => (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(n) ? n : `'${n}'`));
    if (!generic) out.push("sans-serif");
    return `font-family: ${out.join(", ")}`;
  });
}

/** Mede as peças desenhadas pelo navegador. */
export async function auditHtml(designs: Design[], files: ClientFile[], fonts: FontCatalog): Promise<AuditIssue[]> {
  const issues: AuditIssue[] = [];
  const known = new Set(knownFamilies(fonts).map(normFamily));
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  try {
    for (const [i, d] of designs.entries()) {
      if (!d.html) continue;
      const html = d.html;
      // Fontes usadas precisam existir e estar carregadas
      const fams = new Set<string>();
      html.replace(/font-family\s*:\s*([^;"]+)/gi, (_, l: string) => (fams.add(l.split(",")[0].trim().replace(/^['"]|['"]$/g, "").replace(/&quot;/g, "")), ""));
      for (const f of fams) {
        if (!known.has(normFamily(f))) issues.push({ piece: i, kind: "fonte", text: `Fonte "${f}" não existe na identidade nem no app (vai cair na fonte reserva).` });
        else if (BUNDLED_FONTS[f]) await loadBundledFont(f);
      }
      for (const m of html.matchAll(/data-file="([^"]+)"/g)) if (!files.some((f) => f.id === m[1])) issues.push({ piece: i, kind: "foto", text: `Imagem ${m[1]} não existe no banco do cliente.` });
      const root = document.createElement("div");
      root.style.cssText = `position:relative;width:${d.width}px;height:${d.height}px;overflow:hidden;font-family:Poppins,sans-serif;`;
      root.innerHTML = resolveHtml(html, files);
      host.appendChild(root);
      await document.fonts.ready;
      const box = root.getBoundingClientRect();
      // Blocos de texto (o mais interno que tem texto próprio)
      const texts = Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6,p,div,span,li,strong,em,small")).filter((el) =>
        !el.closest("svg") && Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim()) && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).opacity !== "0");
      const label = (el: HTMLElement) => `“${(el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}”`;
      const rects = texts.map((el) => ({ el, r: el.getBoundingClientRect() }));
      for (const { el, r } of rects) {
        if (r.width === 0 || r.height === 0) continue;
        const L = r.left - box.left, T = r.top - box.top, R = r.right - box.left, B = r.bottom - box.top;
        if (L < -1 || T < -1 || R > d.width + 1 || B > d.height + 1) issues.push({ piece: i, kind: "fora", text: `Texto ${label(el)} sai da área da arte.` });
        else if (L < 40 || T < 40 || R > d.width - 40 || B > d.height - 40) issues.push({ piece: i, kind: "margem", text: `Texto ${label(el)} colado na borda (menos de 40px).` });
        const cs = getComputedStyle(el);
        if ((el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== "visible") || (el.scrollHeight > el.clientHeight + 2 && cs.overflowY !== "visible") || (cs.whiteSpace === "nowrap" && el.scrollWidth > el.clientWidth + 2))
          issues.push({ piece: i, kind: "cortado", text: `Texto ${label(el)} não cabe na própria caixa (fica cortado).` });
        const fam = cs.fontFamily.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
        if (fam && !/^(serif|sans-serif)$/i.test(fam) && !document.fonts.check(`${cs.fontWeight} 20px "${fam}"`)) issues.push({ piece: i, kind: "fonte", text: `Fonte "${fam}" (peso ${cs.fontWeight}) não carregou em ${label(el)}.` });
      }
      // Sobreposição entre blocos de texto diferentes (que não estão um dentro do outro)
      for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
        const A = rects[a], Bq = rects[b];
        if (A.el.contains(Bq.el) || Bq.el.contains(A.el)) continue;
        const w = Math.min(A.r.right, Bq.r.right) - Math.max(A.r.left, Bq.r.left), h = Math.min(A.r.bottom, Bq.r.bottom) - Math.max(A.r.top, Bq.r.top);
        if (w > 4 && h > 4 && w * h > 0.12 * Math.min(A.r.width * A.r.height, Bq.r.width * Bq.r.height)) issues.push({ piece: i, kind: "sobreposto", text: `Textos sobrepostos: ${label(A.el)} × ${label(Bq.el)}.` });
      }
      root.remove();
    }
  } finally { host.remove(); }
  // Sem repetir a mesma frase
  const seen = new Set<string>();
  return issues.filter((x) => { const k = `${x.piece}|${x.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export const auditText = (issues: AuditIssue[]) => issues.map((x) => `- Peça ${x.piece + 1}: ${x.text}`).join("\n");

// ───────────── Memória de lições ─────────────

export interface AgencyLesson { id: string; text: string; area: "copy" | "design"; weight: number; active: boolean; at: string }
const simWords = (s: string) => new Set(s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 3));
function similar(a: string, b: string) {
  const A = simWords(a), B = simWords(b); if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/**
 * Registra lições a partir dos problemas que a auditoria encontrou na 1ª versão.
 * O Claude resume em regras curtas: as do cliente vão para os Aprendizados dele; as gerais, para a memória da agência.
 * Regras parecidas com as já existentes reforçam o peso em vez de duplicar.
 */
export async function recordLessons(p: Pick<Platform, "db" | "sample" | "userId">, knowledge: ClientKnowledge, problems: string[], area: "copy" | "design"): Promise<number> {
  if (!p.db || !p.sample || !problems.filter(Boolean).length) return 0;
  const db = p.db;
  const agencyDoc = db.doc("settings/memory");
  const agency = (((await agencyDoc.get().catch(() => null))?.data() as { lessons?: AgencyLesson[] } | undefined)?.lessons ?? []);
  const prefs = knowledge.preferences;
  let r: { client?: string[]; agency?: string[] } | null = null;
  try {
    r = (await p.sample.json(
      `Você mantém a memória de qualidade de uma agência de marketing. Abaixo estão problemas que a auditoria encontrou na 1ª versão de um ${area === "copy" ? "texto (copy)" : "design"} do cliente ${knowledge.client.name}.\n` +
      `Transforme-os em REGRAS curtas e acionáveis (imperativo, 1 frase cada) para evitar que se repitam. Separe: "client" = regras específicas deste cliente (marca, nomes, fatos, estilo); "agency" = regras gerais válidas para qualquer cliente.\n` +
      `Não repita regras que já existem (listadas abaixo) e ignore problemas pontuais que não viram regra. No máximo 3 de cada.\n\n## Problemas\n${problems.slice(0, 20).map((x) => `- ${x}`).join("\n")}` +
      `\n\n## Regras já existentes do cliente\n${prefs.filter((x) => x.active).map((x) => `- ${x.statement}`).join("\n") || "(nenhuma)"}` +
      `\n\n## Regras já existentes da agência\n${agency.filter((x) => x.active).map((x) => `- ${x.text}`).join("\n") || "(nenhuma)"}` +
      `\n\nResponda só com JSON: {"client": string[], "agency": string[]}`,
      { modelTier: "quick" })) as { client?: string[]; agency?: string[] };
  } catch { return 0; }
  let saved = 0;
  const now = new Date().toISOString();
  for (const text of (r?.client ?? []).map(String).filter((x) => x.trim().length > 8).slice(0, 3)) {
    const same = prefs.find((x) => similar(x.statement, text) >= 0.6);
    try {
      if (same) await db.doc(`clients/${knowledge.client.id}/preferences/${same.id}`).update({ weight: (same.weight ?? 1) + 1, active: true });
      else await db.collection(`clients/${knowledge.client.id}/preferences`).add({ category: area === "copy" ? "texto" : "visual", statement: text.trim(), source: "AUDIT", weight: 1, active: true, createdAt: now } as unknown as Record<string, unknown>);
      saved++;
    } catch { /* sem permissão: segue */ }
  }
  const next = [...agency];
  for (const text of (r?.agency ?? []).map(String).filter((x) => x.trim().length > 8).slice(0, 3)) {
    const same = next.find((x) => similar(x.text, text) >= 0.6);
    if (same) { same.weight += 1; same.active = true; same.at = now; }
    else next.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: text.trim(), area, weight: 1, active: true, at: now });
    saved++;
  }
  if (next.length !== agency.length || (r?.agency ?? []).length) await agencyDoc.set({ lessons: next.slice(-80) }).catch(() => {});
  return saved;
}

/** Lições ativas da agência para o contexto do Claude. */
export function agencyLessonsText(lessons: AgencyLesson[] | undefined, area?: "copy" | "design"): string {
  const list = (lessons ?? []).filter((x) => x.active && (!area || x.area === area)).sort((a, b) => b.weight - a.weight).slice(0, 25);
  return list.length ? `## Lições da agência (auditorias anteriores — siga sempre)\n${list.map((x) => `- ${x.text}`).join("\n")}` : "";
}

export type { Preference };
