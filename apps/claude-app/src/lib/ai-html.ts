import { clientContext, designFiles, DESIGN_STYLES, GENERAL_RULES, skillsText, smallImage, tierFor, type ClientKnowledge, type DesignConcept, type DesignResult } from "./ai";
import { loadImage, sanitizeDesign, SIZES, visibleBox, type Design, type FontCatalog } from "./design";
import { artTextSpec, artTextsFor, checkCopy, copyCheckSummary, issuesText, type CopyCheck } from "./design-copy";
import { toneLabel, tonesFor } from "./design-quality";
import { BUNDLED_FONTS, htmlTextBlocks, htmlToPng } from "./html-design";
import { auditHtml, auditText, fixFontFamilies, type AuditIssue } from "./audit";
import type { ClientFile, Content, Copy, Skill } from "./model";
import type { SampleFn } from "./platform";

/**
 * Criação de artes em HTML/CSS: conceito → peças → revisão com a arte renderizada (até 2 rodadas) → conferência
 * do texto. Usa tudo o que o cliente tem no programa: identidade visual, banco de imagens (com descrições),
 * logos (com a proporção visível e o tom), referências visuais (vistas pelo Claude), aprendizados e orientações.
 */

const HTML_GUIDE = (w: number, h: number) => `## Como escrever cada peça (HTML/CSS)
- Cada peça é um fragmento HTML colocado dentro de uma área de EXATAMENTE ${w}×${h}px (position:relative; overflow:hidden). Monte em camadas com position:absolute (left/top/width/height em px) e estilos inline (atributo style). Pode usar um único <style> com classes.
- Tags: div, span, p, h1–h6, strong, em, small, img e SVG inline (svg, g, path, rect, circle, ellipse, line, polygon, defs, linearGradient, radialGradient, stop, clipPath, mask, pattern, filter). Nada de script, link, iframe, formulário ou URL externa.
- FOTOS E LOGOS: só do banco do cliente, assim: <img data-file="ID_DO_ARQUIVO" alt="…" style="…"> (sem src). Use object-fit (cover/contain), object-position, border-radius, clip-path, mask-image (fade), filter: drop-shadow(...) em recortes PNG sem fundo, e fotos maiores que a área (sangrando) quando fizer sentido. Logo: use o arquivo cujo tom contrasta com o fundo onde ele fica.
- FONTES: font-family somente das famílias listadas em "Fontes disponíveis", com os pesos listados.
- RECURSOS QUE DÃO PROFUNDIDADE (use com intenção): degradês radiais e lineares com várias paradas e posição (radial-gradient(circle at Xpx Ypx, …)); luz/brilho atrás do ponto focal; padrões de fundo (grade/linhas/pontos com repeating/linear-gradient + background-size) suavizados com mask-image radial; anéis e arcos com border em rgba; formas com blur (filter: blur) como luz; box-shadow e drop-shadow suaves; sobreposição de planos (z-index); rotação leve (transform: rotate); clip-path para recortes geométricos; texto com contorno (-webkit-text-stroke) ou com pesos/cores misturados via <span> na mesma frase; selos, etiquetas em pílula, numeração "01/05"; ilustrações e ícones próprios em SVG com degradês (ids únicos por peça, prefixo p{n}-).
- LEITURA: margem de segurança de 80px para textos; em stories/reels nada importante nos 250px do topo e 350px da base. Texto sempre com contraste (use véu/degradê atrás quando estiver sobre foto). Caixas de texto com largura definida (sem texto saindo da área).
- NUNCA: caixas de "foto a enviar"/placeholder, lorem ipsum, cores fora da paleta da marca, fontes fora da lista, texto da legenda dentro da arte.`;

export function piecesFor(c: Content, copy: Copy) {
  return c.format === "CAROUSEL" ? Math.max(1, Math.min(10, copy.slides?.length ?? 1)) : c.format === "STORIES" ? Math.max(1, Math.min(5, copy.stories?.length ?? 1)) : 1;
}

/** Lista de fontes que a arte pode usar: as da marca (arquivos do cliente) e as publicadas com o app. */
function fontsText(fonts: FontCatalog): string {
  const brand = fonts.map((f) => `- "${f.family}" (${f.role === "primary" ? "fonte principal da marca" : f.role === "secondary" ? "fonte secundária da marca" : "fonte da marca"}): pesos ${f.weights.join(", ")}${f.italic ? "; itálico" : ""}`);
  const other = Object.entries(BUNDLED_FONTS).filter(([fam]) => !fonts.some((f) => f.family.toLowerCase() === fam.toLowerCase())).map(([fam, e]) => `"${fam}" (${e.weights.join("/")})`);
  return `${brand.length ? brand.join("\n") : "(a marca não tem fontes cadastradas)"}\nOutras disponíveis (use só se a identidade pedir ou a marca não tiver fonte): ${other.join(", ")}`;
}

interface Ctx {
  knowledge: ClientKnowledge; c: Content; copy: Copy; fonts: FontCatalog; files: ClientFile[]; size: { width: number; height: number };
  pieces: number; fileList: string; refs: { b: Blob; label: string }[]; spec: ReturnType<typeof artTextsFor>; extras: string[]; maxImgs: number;
}

/** Junta tudo o que o programa sabe do cliente para a criação. */
async function buildCtx(sample: SampleFn, knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, pieces?: number): Promise<Ctx> {
  const size = SIZES[c.format];
  const n = pieces ?? piecesFor(c, copy);
  const files = designFiles(knowledge.files);
  const tones = await tonesFor(files);
  const rank = (f: ClientFile) => (f.kind === "LOGO" ? 0 : f.kind === "IMAGE" && f.aiDescription ? 1 : f.kind === "IMAGE" ? 3 : 2);
  const ordered = [...files].sort((a, b) => rank(a) - rank(b));
  const visible = new Map<string, string>();
  for (const f of ordered.filter((x) => x.kind === "LOGO").slice(0, 8)) {
    try { const img = await loadImage(f.url); const b = visibleBox(img); if (b.w < img.width || b.h < img.height) visible.set(f.id, `parte visível ${Math.round(b.w)}×${Math.round(b.h)} dentro de ${img.width}×${img.height} (use object-fit:contain numa caixa com essa proporção)`); } catch { /* sem medida */ }
  }
  const fileList = [...ordered.filter((f) => f.kind === "LOGO").slice(0, 8), ...ordered.filter((f) => f.kind !== "LOGO")].slice(0, 50).map((f) => {
    const tone = toneLabel(tones.get(f.id) ?? { lum: 0.5, transparent: false, known: false });
    return `- ${f.id} · ${f.kind}${f.folder ? ` · pasta ${f.folder}` : ""} · ${f.title}${visible.get(f.id) ? ` · ${visible.get(f.id)}` : f.width ? ` · ${f.width}×${f.height}` : ""}${tone ? ` · ${tone}` : ""}${f.aiDescription ? ` · ${f.aiDescription}` : ""}${f.tags?.length ? ` · ${f.tags.join(", ")}` : ""}${f.credit ? ` · foto de banco (${f.credit.author})` : ""}`;
  }).join("\n");
  const caps = await sample.limits().catch(() => null);
  const maxImgs = Math.min(6, caps?.images?.maxCount ?? 0);
  // Referências visuais do cliente (prioriza as de design) e fotos com mais chance de entrar
  const visuals = [
    ...knowledge.references.filter((r) => r.fileUrl && (r.fileMime ?? "").startsWith("image/")).sort((a, b) => Number(b.type === "DESIGN") - Number(a.type === "DESIGN")).slice(0, 3).map((r) => ({ label: `referência visual "${r.title}"${r.notes ? ` (${r.notes})` : ""}`, url: r.fileUrl! })),
    ...files.filter((f) => f.kind === "LOGO").slice(0, 2).map((f) => ({ label: `logo ${f.id} "${f.title}" (mostrado sobre cinza)`, url: f.url })),
    ...files.filter((f) => f.kind === "IMAGE" && f.favorite).slice(0, 2).map((f) => ({ label: `foto do banco ${f.id}${f.aiDescription ? ` — ${f.aiDescription}` : ""}`, url: f.url })),
  ].slice(0, Math.max(0, maxImgs - 1));
  const refs = (await Promise.all(visuals.map((v) => smallImage(v.url)))).map((b, i) => (b ? { b, label: visuals[i].label } : null)).filter(Boolean) as { b: Blob; label: string }[];
  return { knowledge, c, copy, fonts, files, size, pieces: n, fileList, refs, spec: artTextsFor(c.format, copy, n), extras: [knowledge.client.name, knowledge.client.profile?.website ?? ""].filter(Boolean), maxImgs };
}

/** Peças → texto (para conferir com a copy). */
function textCheck(ctx: Ctx, designs: Design[]): CopyCheck {
  const pseudo = designs.map((d) => ({ ...d, layers: htmlTextBlocks(d.html ?? "").map((t, i) => ({ id: `t${i}`, type: "text" as const, name: "t", text: t, x: 0, y: 0, w: 0, h: 0 })) }));
  return checkCopy(pseudo, ctx.spec, ctx.extras).check;
}

const toPieces = (ctx: Ctx, list: { name?: string; html?: string }[], offset = 0): Design[] =>
  list.filter((p) => p && typeof p.html === "string" && p.html.trim()).map((p, i) => sanitizeDesign({ id: `d${offset + i}`, name: p.name ?? `Peça ${offset + i + 1}`, html: fixFontFamilies(p.html!, ctx.fonts) }, ctx.c.format, ctx.knowledge.client.brand ?? {}, ctx.files, offset + i));

async function ask<T>(sample: SampleFn, prompt: string, images: Blob[], tier: "quick" | "default" | "complex"): Promise<T> {
  if (!images.length) return (await sample.json(prompt, { modelTier: tier })) as T;
  try { return (await sample.json(prompt, { modelTier: tier, images })) as T; }
  catch (e) {
    if (!["images_unavailable", "image_rejected", "too_large", "invalid_request"].includes((e as { code?: string })?.code ?? "")) throw e;
    return (await sample.json(prompt, { modelTier: tier })) as T;
  }
}

function briefBlock(ctx: Ctx, concept: DesignConcept | null, instruction: string) {
  const { c, copy } = ctx;
  return (concept ? `\n\n## Conceito do diretor de arte (execute com fidelidade)\n${JSON.stringify(concept)}` : "") +
    `\n\n## Texto obrigatório por peça (palavra por palavra; pode quebrar linhas e misturar pesos/cores, sem mudar palavras)\n${artTextSpec(ctx.spec)}` +
    `\n\n## Copy aprovada (referência; "visual" = indicação visual de cada slide)\n${JSON.stringify({ headline: copy.headline, artText: copy.artText, slides: copy.slides, stories: copy.stories, hook: copy.script?.hook, cta: copy.cta })}` +
    `\n\n## Briefing\n${JSON.stringify({ title: c.title, theme: c.theme, ...c.body, caption: undefined })}` +
    `\n\n## Fontes disponíveis\n${fontsText(ctx.fonts)}` +
    `\n\n## Banco de imagens e logos do cliente (id · tipo · título · medidas · tom · descrição)\n${ctx.fileList || "(nenhum arquivo — resolva com tipografia, grafismos da marca e SVG próprio)"}` +
    (ctx.refs.length ? `\n\n## Imagens anexadas\n${ctx.refs.map((x, i) => `Imagem ${i + 1}: ${x.label}`).join("\n")}` : "") +
    (instruction ? `\n\n## Orientação da equipe (prioridade)\n${instruction}` : "");
}

/** Gera as peças do post em HTML/CSS. */
export async function generateHtmlDesign(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, instruction = "", onStep?: (s: string) => void): Promise<DesignResult> {
  onStep?.("Lendo identidade, banco de imagens e referências…");
  const ctx = await buildCtx(sample, knowledge, c, copy, fonts);
  const { width, height } = ctx.size;

  // 1) Conceito (varia o estilo em relação aos posts recentes do cliente)
  onStep?.("Diretor de arte definindo o conceito…");
  const recentStyles = knowledge.history.filter((x) => x.id !== c.id && x.designConcept?.style).sort((a, z) => (z.designAt ?? z.updatedAt ?? "").localeCompare(a.designAt ?? a.updatedAt ?? "")).slice(0, 6).map((x) => x.designConcept!.style);
  let concept: DesignConcept | null = null;
  try {
    concept = await ask<DesignConcept>(sample,
      `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director"])}\n\n${clientContext(knowledge, { history: false })}\n\n## Tarefa\n` +
      `Defina o CONCEITO de direção de arte desta peça (${c.format}, ${ctx.pieces} peça(s), ${width}×${height}px) antes de qualquer layout. Considere segmento, posicionamento, público, objetivo, mensagem principal, identidade, as referências visuais anexadas e o que existe no banco de imagens. ` +
      `Escolha UM estilo entre: ${DESIGN_STYLES.join("; ")}.` +
      (recentStyles.length ? ` Os últimos posts deste cliente usaram: ${recentStyles.join("; ")} — escolha um estilo diferente, a não ser que a mensagem exija.` : "") +
      ` Diga quais arquivos do banco usar (ids) e como tratá-los, os elementos gráficos com função, os planos de profundidade, a luz/cor do fundo, o tratamento tipográfico e, em carrossel, o arranjo de cada slide dentro de um sistema consistente.` +
      briefBlock(ctx, null, instruction) +
      `\n\nResponda só com JSON: {"style": string, "idea": string, "focal": string, "composition": string, "imagery": string, "elements": string[], "depth": string, "typography": string, "slides": string[], "avoid": string[]}`,
      ctx.refs.map((r) => r.b), tierFor(skills, ["art-director"], "complex"));
  } catch (e) {
    if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
  }

  // 2) Peças (carrossel em lotes de 3, seguindo o sistema da capa)
  const base = `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director", "graphic-designer"])}\n\n${clientContext(knowledge, { history: false })}\n\n${HTML_GUIDE(width, height)}`;
  let designs: Design[] = [];
  for (let start = 0; start < ctx.pieces; start += 3) {
    const end = Math.min(ctx.pieces, start + 3);
    onStep?.(ctx.pieces > 1 ? `Designer criando as peças ${start + 1}–${end} de ${ctx.pieces}…` : "Designer criando a arte…");
    const r = await ask<{ pieces?: { name?: string; html?: string }[] }>(sample,
      `${base}\n\n## Tarefa\nCrie ${ctx.pieces > 1 ? `as peças ${start + 1} a ${end} (de ${ctx.pieces})` : "a peça"} deste post (${c.format}, ${width}×${height}px) com direção de arte de agência premium: profundidade, detalhes, ponto focal claro e identidade da marca.` +
      (c.format === "CAROUSEL" ? " Carrossel: sistema consistente entre slides (grade, escala tipográfica, posição de numeração e logo), capa mais impactante, miolo com ritmo e arranjos variados, último slide com CTA." : "") +
      (designs.length ? `\n\n## Peças já criadas (siga o mesmo sistema visual)\n${designs.slice(0, 2).map((d, i) => `Peça ${i + 1}:\n${d.html}`).join("\n\n").slice(0, 24000)}` : "") +
      briefBlock(ctx, concept, instruction) +
      `\n\nResponda só com JSON: {"pieces": [{"name": string, "html": string}]} — ${end - start} peça(s), na ordem.`,
      ctx.refs.map((r) => r.b), tierFor(skills, ["graphic-designer"], "complex"));
    const got = toPieces(ctx, Array.isArray(r?.pieces) ? r.pieces.slice(0, end - start) : [], start);
    if (!got.length) throw new Error("O Claude não devolveu as peças. Tente de novo.");
    designs = [...designs, ...got];
  }

  // 3) Revisão com a arte renderizada (até 2 rodadas)
  const rev: { score: number; summary: string }[] = [];
  let firstMeasured: AuditIssue[] = [];
  if (ctx.maxImgs > 0) {
    for (let round = 1; round <= 2; round++) {
      onStep?.(`Diretor de arte revisando a arte pronta (rodada ${round})…`);
      const measured = await auditHtml(designs, ctx.files, ctx.fonts).catch(() => [] as AuditIssue[]);
      if (round === 1) firstMeasured = measured;
      const rv = await reviewRound(sample, skills, ctx, designs, concept, textCheck(ctx, designs), measured).catch((e) => {
        if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
        return null;
      });
      if (!rv) break;
      rev.push({ score: rv.score, summary: rv.summary });
      designs = rv.designs;
      if (!rv.changed || rv.score >= 8.5) break;
    }
  }

  // 4) Texto: o que ainda faltar/sobrar vai para uma correção pontual
  let check = textCheck(ctx, designs);
  if (check.issues.length) {
    onStep?.("Designer corrigindo os textos…");
    const fixed = await editPieces(sample, skills, ctx, designs, check.issues.map((x) => x.piece), `Corrija SOMENTE estes problemas de texto, mantendo todo o resto idêntico:\n${issuesText(check.issues)}`).catch(() => null);
    if (fixed) { designs = fixed; check = textCheck(ctx, designs); }
  }
  // 5) Auditoria final (independente): medição + auditor com as regras; não passou → corrige e audita de novo (até 2 vezes)
  let final = await finalAudit(sample, skills, ctx, designs, concept, onStep);
  const firstAudit = final;
  for (let loop = 1; loop <= 2 && !final.passed; loop++) {
    onStep?.(`Corrigindo o que a auditoria final apontou (rodada ${loop})…`);
    const pieces = [...new Set(final.issues.map((x) => x.piece))];
    const fixed = await editPieces(sample, skills, ctx, designs, pieces.length ? pieces : designs.map((_, i) => i),
      `A auditoria final reprovou a arte. Corrija TODOS estes pontos (mantendo conceito, textos aprovados e o que já está certo):\n${final.issues.map((x) => `- Peça ${x.piece + 1}: ${x.text}`).join("\n")}`).catch(() => null);
    if (!fixed) break;
    designs = fixed;
    final = await finalAudit(sample, skills, ctx, designs, concept, onStep);
  }
  check = textCheck(ctx, designs);
  const note = copyCheckSummary(check);
  const summary = [...rev.map((r, i) => (i ? `${i + 1}ª rodada: ${r.summary}` : r.summary)).filter(Boolean), note && `Texto: ${note}`].filter(Boolean).join(" · ");
  // Lições: o que estava errado antes das correções vira memória (cliente e agência)
  const lessons = [...firstMeasured.map((x) => x.text), ...firstAudit.issues.map((x) => x.text), ...(rev[0]?.summary ? [`Correções que o diretor de arte precisou fazer: ${rev[0].summary}`] : [])];
  return {
    designs, concept, lessons,
    review: { score: final.score, firstScore: rev[0]?.score ?? firstAudit.score, rounds: rev.length, summary: summary || "Sem correções.", issues: final.passed ? [] : final.issues.map((x) => `Peça ${x.piece + 1}: ${x.text}`) },
  };
}

/**
 * Auditoria final de quem não fez a arte: mede (texto cortado, fora, sobreposto, fonte) e o auditor confere as regras
 * da diretriz com as peças renderizadas. Aprova só com nota ≥ 8,5 e sem problema medido.
 */
async function finalAudit(sample: SampleFn, skills: Skill[], ctx: Ctx, designs: Design[], concept: DesignConcept | null, onStep?: (s: string) => void): Promise<{ passed: boolean; score: number; issues: { piece: number; text: string }[] }> {
  onStep?.("Auditoria final da arte…");
  const measured = await auditHtml(designs, ctx.files, ctx.fonts).catch(() => [] as AuditIssue[]);
  const text = textCheck(ctx, designs);
  const issues: { piece: number; text: string }[] = [...measured.map((x) => ({ piece: x.piece, text: x.text })),
    ...text.issues.flatMap((x) => [...x.missing.map((t) => ({ piece: x.piece, text: `Falta o texto aprovado “${t}”.` })), ...x.invented.map((t) => ({ piece: x.piece, text: `Texto fora da copy: “${t.slice(0, 60)}”.` }))])];
  let score = 10;
  if (ctx.maxImgs > 0) {
    const per = Math.max(1, Math.min(4, ctx.maxImgs));
    for (let start = 0; start < designs.length; start += per) {
      const idx = designs.map((_, i) => i).slice(start, start + per);
      const renders = (await Promise.all(idx.map((i) => htmlToPng(designs[i] as Required<Design>, ctx.files, { type: "image/jpeg", maxSide: 720 }).catch(() => null)))).filter(Boolean) as Blob[];
      if (!renders.length) continue;
      try {
        const r = await ask<{ score?: number; issues?: { piece: number; problem: string }[] }>(sample,
          `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director"])}\n\n${clientContext(ctx.knowledge, { history: false, references: true })}\n\n` +
          `Você é o AUDITOR DE QUALIDADE (não fez esta arte). As imagens anexadas são as peças ${idx.map((i) => i + 1).join(", ")} renderizadas do post "${ctx.c.title}". ` +
          `Audite regra por regra e só aprove o que está pronto para publicar numa agência premium:\n` +
          `1. Nada cortado, sobreposto ou saindo da área; margens respeitadas.\n2. Fontes da marca aplicadas (sem fonte reserva visível), hierarquia tipográfica clara.\n3. Só cores da paleta; logo correto, legível e sem distorção.\n4. Contraste e leitura no celular.\n5. Profundidade e acabamento (não é template chapado); ponto focal claro.\n6. Fotos/elementos com função e qualidade; nada inventado ou placeholder.\n7. Aderência ao conceito e às referências; consistência entre peças.\n8. As 7 perguntas da diretriz: chamaria atenção no feed? tem ideia criativa? valoriza a mensagem? imagens bem resolvidas? tipografia com personalidade? marca sem repetição? nível de boa agência?\n` +
          `Nota: 10 = publicaria agora; 8.5 = mínimo aceitável; abaixo disso, liste o que impede.` +
          (concept ? `\n\n## Conceito aprovado\n${JSON.stringify(concept)}` : "") +
          `\n\n## Texto obrigatório por peça\n${artTextSpec(ctx.spec)}` +
          `\n\nResponda só com JSON: {"score": number (0-10), "issues": [{"piece": number (1 = primeira peça), "problem": string (o que está errado e como corrigir)}]}`,
          renders, "complex");
        score = Math.min(score, Math.max(0, Math.min(10, Number(r?.score) || 0)));
        for (const x of Array.isArray(r?.issues) ? r.issues : []) if (x?.problem) issues.push({ piece: Math.max(0, Math.min(designs.length - 1, Number(x.piece) - 1)), text: String(x.problem) });
      } catch (e) {
        if (["not_granted", "rate_limited", "aborted"].includes((e as { code?: string })?.code ?? "")) throw e;
      }
    }
  }
  if (measured.some((x) => x.kind !== "margem")) score = Math.min(score, 7);
  return { passed: score >= 8.5 && !issues.some((x) => !/colado na borda/.test(x.text)), score, issues };
}

/** Uma rodada de revisão: o diretor de arte vê as peças renderizadas e devolve só as que mudou. */
async function reviewRound(sample: SampleFn, skills: Skill[], ctx: Ctx, designs: Design[], concept: DesignConcept | null, check: CopyCheck, measured: AuditIssue[] = []) {
  const per = Math.max(1, Math.min(4, ctx.maxImgs));
  let next = [...designs], changed = false, score = 10, summaries: string[] = [];
  for (let start = 0; start < designs.length; start += per) {
    const idx = designs.map((_, i) => i).slice(start, start + per);
    const renders = (await Promise.all(idx.map((i) => htmlToPng(designs[i] as Required<Design>, ctx.files, { type: "image/jpeg", maxSide: 720 }).catch(() => null)))).filter(Boolean) as Blob[];
    if (!renders.length) continue;
    const r = await ask<{ score?: number; summary?: string; pieces?: { index: number; html: string }[] }>(sample,
      `${GENERAL_RULES}\n\n${skillsText(skills, ["art-director"])}\n\n${clientContext(ctx.knowledge, { history: false, references: true })}\n\n` +
      `Você é o DIRETOR DE ARTE fazendo a revisão. As imagens anexadas são as peças ${idx.map((i) => i + 1).join(", ")} renderizadas (na ordem) do post "${ctx.c.title}" do cliente ${ctx.knowledge.client.name}.` +
      `\nAvalie com rigor: ideia criativa, ponto focal e hierarquia, profundidade (planos, luz, sobreposição), uso das fotos e logos do banco, tipografia (personalidade, pesos, contraste), contraste e leitura no celular, alinhamento e respiro, paleta e identidade da marca, aderência ao conceito e às referências, texto cortado/sobreposto/fora da área, consistência do carrossel.` +
      `\nCRITÉRIO FINAL — se alguma resposta for "não", corrija: chamaria atenção num feed profissional? existe uma ideia criativa? a direção de arte valoriza a mensagem? imagens e elementos bem resolvidos? tipografia com personalidade e hierarquia? respeita a marca sem ficar repetitiva? qualidade de boa agência?` +
      `\nNÃO altere as palavras dos textos (copy aprovada). Devolva o HTML COMPLETO apenas das peças que você corrigir.` +
      (check.issues.length ? `\n\n## Problemas de texto detectados (corrija junto)\n${issuesText(check.issues.filter((x) => idx.includes(x.piece)))}` : "") +
      (measured.some((x) => idx.includes(x.piece)) ? `\n\n## Problemas MEDIDOS no navegador (corrija obrigatoriamente)\n${auditText(measured.filter((x) => idx.includes(x.piece)))}` : "") +
      `\n\n${HTML_GUIDE(ctx.size.width, ctx.size.height)}` +
      (concept ? `\n\n## Conceito aprovado\n${JSON.stringify(concept)}` : "") +
      `\n\n## Texto obrigatório por peça\n${artTextSpec(ctx.spec)}\n\n## Fontes disponíveis\n${fontsText(ctx.fonts)}\n\n## Banco de imagens e logos\n${ctx.fileList || "(nenhum)"}` +
      `\n\n## HTML atual das peças\n${idx.map((i) => `### Peça ${i + 1}\n${designs[i].html}`).join("\n\n").slice(0, 60000)}` +
      `\n\nResponda só com JSON: {"score": number (0-10, nota ANTES da correção), "summary": string (o que corrigiu, curto), "pieces": [{"index": number (1 = primeira peça), "html": string}] (só as corrigidas; [] se nenhuma)}`,
      renders, "complex");
    score = Math.min(score, Number(r?.score) || 0);
    if (r?.summary) summaries.push(String(r.summary));
    for (const p of Array.isArray(r?.pieces) ? r.pieces : []) {
      const i = Number(p?.index) - 1;
      if (!idx.includes(i) || typeof p.html !== "string" || !p.html.trim()) continue;
      const [d] = toPieces(ctx, [{ name: designs[i].name, html: p.html }], i);
      if (d) { next[i] = d; changed = true; }
    }
  }
  return { designs: next, changed, score, summary: summaries.join(" ") };
}

/** Aplica um pedido da equipe só nas peças indicadas (as outras não mudam). */
async function editPieces(sample: SampleFn, skills: Skill[], ctx: Ctx, designs: Design[], indices: number[], request: string): Promise<Design[]> {
  const idx = [...new Set(indices)].filter((i) => i >= 0 && i < designs.length);
  const renders = ctx.maxImgs > 0 ? (await Promise.all(idx.slice(0, ctx.maxImgs).map((i) => htmlToPng(designs[i] as Required<Design>, ctx.files, { type: "image/jpeg", maxSide: 720 }).catch(() => null)))).filter(Boolean) as Blob[] : [];
  const r = await ask<{ pieces?: { index: number; html: string }[] }>(sample,
    `${GENERAL_RULES}\n\n${skillsText(skills, ["graphic-designer", "art-director"])}\n\n${clientContext(ctx.knowledge, { history: false })}\n\n` +
    `## Tarefa\nAplique o pedido abaixo SOMENTE nas peças ${idx.map((i) => i + 1).join(", ")} do post "${ctx.c.title}". Mude apenas o necessário para atender ao pedido e mantenha todo o resto (conceito, sistema visual, textos aprovados). As imagens anexadas são essas peças como estão agora.` +
    `\n\n## Pedido\n${request}` +
    `\n\n${HTML_GUIDE(ctx.size.width, ctx.size.height)}` +
    `\n\n## Texto obrigatório por peça\n${artTextSpec(ctx.spec)}\n\n## Fontes disponíveis\n${fontsText(ctx.fonts)}\n\n## Banco de imagens e logos\n${ctx.fileList || "(nenhum)"}` +
    `\n\n## HTML atual\n${idx.map((i) => `### Peça ${i + 1}\n${designs[i].html}`).join("\n\n").slice(0, 60000)}` +
    `\n\nResponda só com JSON: {"pieces": [{"index": number (1 = primeira peça), "html": string}]}`,
    renders, "complex");
  const next = [...designs];
  let changed = 0;
  for (const p of Array.isArray(r?.pieces) ? r.pieces : []) {
    const i = Number(p?.index) - 1;
    if (!idx.includes(i) || typeof p.html !== "string" || !p.html.trim()) continue;
    const [d] = toPieces(ctx, [{ name: designs[i].name, html: p.html }], i);
    if (d) { next[i] = { ...d, id: designs[i].id }; changed++; }
  }
  if (!changed) throw new Error("O Claude não devolveu a peça ajustada. Tente de novo.");
  return next;
}

/** Ajuste pedido pela equipe numa peça (ou em todas): "comentário por imagem". */
export async function adjustHtmlDesign(sample: SampleFn, skills: Skill[], knowledge: ClientKnowledge, c: Content, copy: Copy, fonts: FontCatalog, designs: Design[], indices: number[], request: string, onStep?: (s: string) => void): Promise<{ designs: Design[]; textNote: string }> {
  onStep?.("Preparando…");
  const ctx = await buildCtx(sample, knowledge, c, copy, fonts, designs.length);
  onStep?.(indices.length === 1 ? `Ajustando a peça ${indices[0] + 1}…` : "Ajustando as peças…");
  let next = await editPieces(sample, skills, ctx, designs, indices, request);
  const check = textCheck(ctx, next);
  const mine = check.issues.filter((x) => indices.includes(x.piece));
  if (mine.length) {
    onStep?.("Conferindo os textos…");
    next = await editPieces(sample, skills, ctx, next, mine.map((x) => x.piece), `Corrija SOMENTE estes problemas de texto, mantendo o resto:\n${issuesText(mine)}`).catch(() => next);
  }
  return { designs: next, textNote: copyCheckSummary({ fixed: 0, issues: textCheck(ctx, next).issues.filter((x) => indices.includes(x.piece)) }) };
}

/** Conferência dos textos de um design em HTML (estúdio). */
export function htmlTextIssues(c: Content, copy: Copy, designs: Design[], clientName: string): CopyCheck {
  const spec = artTextsFor(c.format, copy, designs.length);
  const pseudo = designs.map((d) => ({ ...d, layers: htmlTextBlocks(d.html ?? "").map((t, i) => ({ id: `t${i}`, type: "text" as const, name: "t", text: t, x: 0, y: 0, w: 0, h: 0 })) }));
  return checkCopy(pseudo, spec, [clientName]).check;
}
