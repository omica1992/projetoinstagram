import { creditText, downloadUrl, searchPhotos, unsplashErrorMessage, type StockPhoto } from "../lib/unsplash";
import { statusAfterEdit, isApprovedState } from "@mibia/core/workflow";
import { useApp } from "../app";
import { adaptPieceWithPhoto, designFiles, designTextIssues, fixDesignTexts, generateDesign } from "../lib/ai";
import { issuesText } from "../lib/design-copy";
import { recordLessons } from "../lib/audit";
import { adjustHtmlDesign, htmlTextIssues } from "../lib/ai-html";
import { HtmlInspector, HtmlStage, PieceComment, updateElement } from "./html-studio";
import { BUNDLED_FONTS, tagElements } from "../lib/html-design";
import type { ClientKnowledge } from "../lib/ai";
import { audit, clean, now } from "../lib/data";
import { drawDesign, designToPng, EXTRA_FONTS, iconImage, layerAt, loadBrandFonts, loadedWeights, loadGoogleFont, nearestWeight, SIZES, type Design, type DesignLayer, type FontCatalog } from "../lib/design";
import { weightLabel } from "../lib/fonts";
import { ICONS } from "../lib/icons";
import { optimizeImage, uploadAsset, imageSize, assetErrorMessage } from "../lib/files";
import { newId } from "../lib/data";
import type { ClientFile, Content } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { makeZip } from "../lib/zip";
import { runJob } from "../lib/jobs";
import { useJobs } from "../ui/jobs";
import { bringDriveImages } from "./drive";
import { checkDesign, tonesFor, type QualityIssue, type Tone } from "../lib/design-quality";
import { Button, Card, ConfirmButton, cx, Field, Loading, Modal, Notice, toast } from "../ui/kit";

const { useState, useEffect, useRef } = React;

function slug(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 50) || "design";
}

/** Grava o design no conteúdo lendo a versão atual do banco (funciona mesmo com a tela fechada). */
export async function saveDesignToContent(p: ReturnType<typeof useApp>["p"], contentId: string, next: Design[], note: string, source: "AI" | "HUMAN", extra: Record<string, unknown> = {}) {
  const ref = p.db!.doc(`contents/${contentId}`);
  const cur = (await ref.get()).data() as unknown as Content;
  const status = cur.status === "COPY" && next.length ? "DESIGN" : statusAfterEdit(cur.status);
  const prev = cur.versions ?? [];
  // Guarda as últimas versões do design para poder voltar (limitado para caber no documento)
  let history = [...(cur.designHistory ?? []), ...(cur.designs?.length ? [{ at: cur.designAt ?? now(), note: (prev[prev.length - 1]?.note ?? "versão anterior").slice(0, 60), designs: cur.designs }] : [])].slice(-6);
  while (history.length && JSON.stringify(history).length > 120_000) history = history.slice(1);
  await ref.update(clean({
    designs: next, designAt: now(), status, updatedAt: now(), designHistory: history, ...extra,
    versions: [...prev, { n: (prev[prev.length - 1]?.n ?? 0) + 1, at: now(), by: p.userId, source, note: status !== cur.status && isApprovedState(cur.status) ? `${note} (voltou para Validação)` : note, snapshot: { title: cur.title, body: cur.body, copy: cur.copy ?? undefined } }].slice(-20),
  }));
  await audit(p.db, p.userId, "content.design", "Content", `${note}: "${cur.title}"`, { entityId: contentId, clientId: cur.clientId });
  return { status, before: cur.status };
}

/** Estúdio de design de um conteúdo: gera com o Claude, edita as camadas e exporta. */
export function DesignStudio({ content: c, knowledgeFor, onClose }: { content: Content; knowledgeFor: (clientId: string) => Promise<ClientKnowledge>; onClose: () => void }) {
  const { p, skills } = useApp();
  const [k, setK] = useState<ClientKnowledge | null>(null);
  // Artes em HTML recebem ids de edição (data-eid) ao abrir, sem contar como alteração
  const withIds = (ds: Design[] | null | undefined) => (ds ?? []).map((x) => (x.html && !x.html.includes("data-eid") ? { ...x, html: tagElements(x.html) } : x));
  const [designs, setDesignsRaw] = useState<Design[]>(() => withIds(c.designs));
  // Desfazer/refazer: cada edição guarda o estado anterior (edições seguidas em menos de 0,7s — digitar, arrastar — contam como uma)
  const past = useRef<Design[][]>([]);
  const future = useRef<Design[][]>([]);
  const lastPush = useRef(0);
  const [, setHistTick] = useState(0);
  function setDesigns(next: Design[]) {
    const t = Date.now();
    if (t - lastPush.current > 700) { past.current = [...past.current.slice(-49), designs]; future.current = []; }
    lastPush.current = t;
    setDesignsRaw(next); setHistTick((n) => n + 1);
  }
  function undo() {
    const prev = past.current.pop(); if (!prev) return;
    future.current.push(designs); lastPush.current = 0;
    setDesignsRaw(prev); setIdx((i) => Math.min(i, Math.max(0, prev.length - 1))); setHistTick((n) => n + 1);
  }
  function redo() {
    const nxt = future.current.pop(); if (!nxt) return;
    past.current.push(designs); lastPush.current = 0;
    setDesignsRaw(nxt); setHistTick((n) => n + 1);
  }
  function resetHistory() { past.current = []; future.current = []; lastPush.current = 0; setHistTick((n) => n + 1); }
  const [saved, setSaved] = useState(() => JSON.stringify(withIds(c.designs)));
  const [idx, setIdx] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [fontsReady, setFontsReady] = useState(0);
  const [fonts, setFonts] = useState<FontCatalog>([]);
  const [useDrive, setUseDrive] = useState(true);
  const [sequence, setSequence] = useState(false);
  // Seletores: foto (para o slide, para trocar a camada ou para adicionar) e ícone
  const [picker, setPicker] = useState<null | "slide" | "layer" | "add" | "icon">(null);
  const [extraWeights, setExtraWeights] = useState<Record<string, number[]>>({});
  const review = c.designReview ?? null;
  const jobsNow = useJobs();
  const job = [...jobsNow].reverse().find((j) => j.target === c.id && j.kind === "design");
  const generating = job?.status === "running";
  // Quando o design gerado em segundo plano chega, a tela aberta mostra a versão nova (se não houver edição pendente)
  useEffect(() => {
    const incoming = JSON.stringify(withIds(c.designs));
    if (incoming !== JSON.stringify(designs) && (JSON.stringify(designs) === saved || !designs.length)) { setDesignsRaw(withIds(c.designs)); resetHistory(); setSaved(incoming); setIdx((i) => Math.min(i, Math.max(0, (c.designs?.length ?? 1) - 1))); setSel(null); }
  }, [c.designAt]);
  const [tones, setTones] = useState<Map<string, Tone>>(new Map());
  const [issues, setIssues] = useState<QualityIssue[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const ro = !p.canWrite;

  useEffect(() => {
    knowledgeFor(c.clientId).then(async (kn) => {
      setK(kn);
      setFonts(await loadBrandFonts(kn.client.brand ?? {}, kn.files.filter((f) => f.kind === "FONT")));
      setTones(await tonesFor(designFiles(kn.files)));
      setFontsReady((n) => n + 1);
    }).catch((e) => toast.err(dbErrorMessage(e)));
  }, [c.clientId]);

  const files: ClientFile[] = k ? designFiles(k.files) : [];
  const d = designs[idx];
  const layer = d?.layers.find((l) => l.id === sel) ?? null;
  // Arte em HTML/CSS (motor novo): seleção por elemento
  const isHtml = Boolean(d?.html);
  const [selEl, setSelEl] = useState<string | null>(null);
  useEffect(() => setSelEl(null), [idx]);
  const dirty = JSON.stringify(designs) !== saved;

  useEffect(() => { if (canvas.current && d) void drawDesign(canvas.current, d, files, sel); }, [d, sel, fontsReady, files.length]);
  // Checagem de qualidade ao vivo (contraste, texto cabendo, margens, hierarquia)
  useEffect(() => {
    if (!d || !k) return setIssues([]);
    const t = setTimeout(() => setIssues(checkDesign(d, { files, tones, brand: k.client.brand ?? {}, fonts }).issues), 250);
    return () => clearTimeout(t);
  }, [d, tones, fonts, fontsReady]);
  // Conferência dos textos com a copy aprovada (falta, fora da copy, repetido, sobreposto)
  const textCheck = c.copy && designs.length && k && !designs.some((x) => x.html) ? designTextIssues(c, c.copy, designs, k.client.name) : null;
  const textIssues = textCheck?.issues ?? [];
  const htmlIssues = c.copy && designs.some((x) => x.html) && k ? htmlTextIssues(c, c.copy, designs, k.client.name).issues : [];
  function fixTexts() {
    if (!k || !c.copy || !p.sample) return;
    const kn = k, copy = c.copy, current = designs;
    void runJob({ label: `Textos do design: ${c.title}`, kind: "design-text", target: c.id, href: `producao-${c.id}` }, async (step) => {
      step("Designer corrigindo os textos…");
      try {
        const r = await fixDesignTexts(p.sample!, skills.data, kn, c, copy, fonts, current);
        await saveDesignToContent(p, c.id, r.designs, "Textos corrigidos pelo Claude", "AI");
        return r.remaining ? `corrigido; ainda confira: ${r.remaining}` : "textos conferidos com a copy.";
      } catch (e) { throw new Error((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e)); }
    });
  }
  function autoFix(all: boolean) {
    if (!k) return;
    const opts = { files, tones, brand: k.client.brand ?? {}, fonts, fix: true };
    setDesigns(designs.map((x, i) => (all || i === idx ? checkDesign(x, opts).design : x)));
    toast.ok("Correções aplicadas. Confira e salve.");
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault(); if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  function setD(next: Design) { setDesigns(designs.map((x, i) => (i === idx ? next : x))); }
  function setLayer(patch: Partial<DesignLayer>) { if (d && layer) setD({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? { ...l, ...patch } : l)) }); }
  function addLayer(type: DesignLayer["type"]) {
    if (!d || !k) return;
    const b = k.client.brand ?? {};
    const id = "l" + Date.now().toString(36);
    const base = { id, type, name: type === "text" ? "Texto" : type === "rect" ? "Forma" : type === "ellipse" ? "Círculo" : type === "icon" ? "Ícone" : "Imagem", x: 80, y: 80, w: d.width - 160, h: 200 };
    const l: DesignLayer = type === "text" ? { ...base, text: "Novo texto", fontFamily: fonts[0]?.family || b.primaryFont || "Inter", fontSize: 64, fontWeight: nearestWeight(fonts[0]?.weights, 700), fontStyle: "normal", color: "#111111", align: "left", lineHeight: 1.15 }
      : type === "rect" || type === "ellipse" ? { ...base, ...(type === "ellipse" ? { w: 300, h: 300 } : {}), fill: b.colors?.[0]?.hex ?? "#0D6E5B", radius: 0, opacity: 1 }
      : { ...base, h: d.width - 160, fileId: files[0]?.id, fit: "cover" };
    if (type === "image" && !l.fileId) return toast.err("Este cliente não tem imagens no banco.");
    setD({ ...d, layers: [...d.layers, l] });
    setSel(id);
  }
  function addIcon(name: string) {
    if (!d || !k) return;
    if (layer?.type === "icon" && picker === "icon" && sel) { setLayer({ icon: name }); setPicker(null); return; }
    const id = "l" + Date.now().toString(36);
    const color = k.client.brand?.colors?.find((x) => x.role === "primary")?.hex ?? "#111111";
    setD({ ...d, layers: [...d.layers, { id, type: "icon", name: ICONS[name]?.label.split(" ")[0] ?? "Ícone", x: d.width / 2 - 80, y: d.height / 2 - 80, w: 160, h: 160, icon: name, color, strokeWidth: 2, opacity: 1 }] });
    setSel(id); setPicker(null);
  }
  function placePhoto(f: ClientFile) {
    if (!d) return;
    if (d.html) {
      const html = d.html;
      if (picker === "layer" && selEl) setD({ ...d, html: updateElement(html, selEl, (x) => { x.setAttribute("data-file", f.id); x.removeAttribute("src"); }) });
      else if (picker === "add") setD({ ...d, html: html + `<img data-file="${f.id}" alt="${(f.title ?? "").replace(/"/g, "")}" style="position:absolute;left:80px;top:80px;width:${d.width - 160}px;height:${Math.round((d.width - 160) * 0.75)}px;object-fit:cover;border-radius:24px;z-index:5">` });
      else setD({ ...d, html: `<img data-file="${f.id}" alt="" style="position:absolute;left:0;top:0;width:${d.width}px;height:${d.height}px;object-fit:cover;z-index:0">` + html });
      setPicker(null); return;
    }
    if (picker === "layer" && layer?.type === "image") { setLayer({ fileId: f.id }); setPicker(null); return; }
    const id = "l" + Date.now().toString(36);
    const img: DesignLayer = picker === "add"
      ? { id, type: "image", name: "Foto", x: 80, y: 80, w: d.width - 160, h: Math.round((d.width - 160) * 0.75), fileId: f.id, fit: "cover", radius: 24, opacity: 1 }
      : { id, type: "image", name: "Foto (fundo)", x: 0, y: 0, w: d.width, h: d.height, fileId: f.id, fit: "cover", opacity: 1 };
    setD({ ...d, layers: picker === "add" ? [...d.layers, img] : [img, ...d.layers] });
    setSel(id); setPicker(null);
  }
  /** O Claude refaz o slide atual em torno da foto escolhida (tarefa em segundo plano). */
  async function adaptWithPhoto(f: ClientFile) {
    if (!d || !k || !p.sample) return;
    if (d.html) { setPicker(null); return sendComment(`Use a foto ${f.id} (${f.aiDescription || f.title}) com protagonismo nesta imagem, ajustando a composição ao redor dela (enquadramento, véu/degradê para leitura, posição dos textos fora das áreas importantes da foto).`, false, [f]); }
    const pieceIdx = idx, piece = d, kn = k, text = instruction.trim();
    setPicker(null); setInstruction("");
    if (dirty) { try { await persist(designs, "Design editado", "HUMAN"); } catch (e) { return toast.err(dbErrorMessage(e)); } }
    void runJob({ label: `Foto no slide ${pieceIdx + 1}: ${c.title}`, kind: "design", target: c.id, href: `producao-${c.id}` }, async (step) => {
      try {
        step("Claude ajustando o slide à foto escolhida…");
        const kWith = kn.files.some((x) => x.id === f.id) ? kn : { ...kn, files: [f, ...kn.files] };
        const fixed = await adaptPieceWithPhoto(p.sample!, skills.data, kWith, c, piece, f, fonts, text);
        const tonesNow = await tonesFor(designFiles(kWith.files));
        const checked = checkDesign(fixed, { files: designFiles(kWith.files), tones: tonesNow, brand: kn.client.brand ?? {}, fonts, fix: true }).design;
        step("Salvando…");
        const cur = ((await p.db!.doc(`contents/${c.id}`).get()).data() as unknown as Content).designs ?? [];
        const next = cur.map((x, i) => (i === pieceIdx ? checked : x));
        await saveDesignToContent(p, c.id, next, `Slide ${pieceIdx + 1} ajustado à foto escolhida`, "AI");
        return `Slide ${pieceIdx + 1} ajustado com a foto “${f.title}”.`;
      } catch (e) { throw new Error((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e)); }
    });
  }
  /** Comentário por imagem: o Claude ajusta só a peça atual (ou todas) e o pedido fica registrado no post. */
  async function sendComment(text: string, all: boolean, extraFiles: ClientFile[] = []) {
    if (!k || !c.copy || !p.sample) return;
    if (dirty) { try { await persist(designs, "Design editado", "HUMAN"); } catch (e) { return toast.err(dbErrorMessage(e)); } }
    const pieceIdx = idx, kn = extraFiles.length ? { ...k, files: [...extraFiles.filter((x) => !k.files.some((y) => y.id === x.id)), ...k.files] } : k, copy = c.copy;
    const noteId = Date.now().toString(36);
    const ref = p.db!.doc(`contents/${c.id}`);
    const notes = () => ref.get().then((s) => ((s.data() as unknown as Content)?.designNotes ?? []));
    await ref.update(clean({ designNotes: [...(await notes()), { id: noteId, at: now(), by: p.userId, piece: all ? null : pieceIdx, text, status: "running" }].slice(-60) })).catch(() => {});
    const mark = async (status: "done" | "error", result: string) => { await ref.update(clean({ designNotes: (await notes()).map((n) => (n.id === noteId ? { ...n, status, result } : n)) })).catch(() => {}); };
    void runJob({ label: `Ajuste ${all ? "do post" : `da imagem ${pieceIdx + 1}`}: ${c.title}`, kind: "design-adjust", target: c.id, href: `producao-${c.id}` }, async (step) => {
      try {
        const cur = ((await ref.get()).data() as unknown as Content).designs ?? designs;
        const indices = all ? cur.map((_, i) => i) : [pieceIdx];
        const r = await adjustHtmlDesign(p.sample!, skills.data, kn, c, copy, fonts, cur, indices, text, step);
        step("Salvando…");
        await saveDesignToContent(p, c.id, r.designs, `Ajuste: ${text.slice(0, 80)}`, "AI");
        await mark("done", r.textNote);
        return `${all ? "post ajustado" : `imagem ${pieceIdx + 1} ajustada`}${r.textNote ? ` · confira: ${r.textNote}` : ""}`;
      } catch (e) {
        const msg = (e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e);
        await mark("error", msg);
        throw new Error(msg);
      }
    });
  }
  async function chooseFont(family: string) {
    if (!layer) return;
    const brandF = fonts.find((x) => x.family === family);
    if (!brandF) {
      await loadGoogleFont(family);
      await document.fonts.load(`700 40px "${family}"`).catch(() => null);
      const ws = loadedWeights(family);
      setExtraWeights((x) => ({ ...x, [family]: ws.length ? ws : [400, 700] }));
      setFontsReady((n) => n + 1);
      setLayer({ fontFamily: family, fontWeight: nearestWeight(ws.length ? ws : [400, 700], layer.fontWeight ?? 400), fontStyle: "normal" });
      return;
    }
    setLayer({ fontFamily: family, fontWeight: nearestWeight(brandF.weights, layer.fontWeight ?? 400), fontStyle: !brandF.italic ? "normal" : layer.fontStyle });
  }
  /** Troca famílias fora da identidade pela fonte da marca, mantendo a hierarquia (pesos próximos). */
  function applyBrandFonts() {
    const main = fonts[0];
    if (!main) return;
    setDesigns(designs.map((x) => ({ ...x, layers: x.layers.map((l) => (l.type !== "text" || fonts.some((f) => f.family === l.fontFamily) ? l : { ...l, fontFamily: main.family, fontWeight: nearestWeight(main.weights, l.fontWeight ?? 400) })) })));
    toast.ok("Fontes da marca aplicadas. Confira e salve.");
  }
  function moveLayer(dir: -1 | 1) {
    if (!d || !layer) return;
    const i = d.layers.findIndex((l) => l.id === layer.id), j = i + dir;
    if (j < 0 || j >= d.layers.length) return;
    const ls = [...d.layers]; [ls[i], ls[j]] = [ls[j], ls[i]];
    setD({ ...d, layers: ls });
  }

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * d.width, y: ((e.clientY - r.top) / r.height) * d.height };
  }
  function onDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!d) return;
    const pt = point(e);
    const hit = layerAt(d, pt.x, pt.y);
    setSel(hit?.id ?? null);
    if (hit && !ro) { drag.current = { id: hit.id, dx: pt.x - hit.x, dy: pt.y - hit.y }; e.currentTarget.setPointerCapture(e.pointerId); }
  }
  function onMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || !d) return;
    const pt = point(e), g = drag.current;
    setD({ ...d, layers: d.layers.map((l) => (l.id === g.id ? { ...l, x: Math.round(pt.x - g.dx), y: Math.round(pt.y - g.dy) } : l)) });
  }

  async function persist(next: Design[], note: string, source: "AI" | "HUMAN") {
    const r = await saveDesignToContent(p, c.id, next, note, source);
    setSaved(JSON.stringify(next));
    return r.status;
  }

  /** Roda como tarefa global: continua se a tela for fechada e avisa quando terminar. */
  function generate() {
    if (!k) return;
    if (!c.copy) return toast.err("Gere ou escreva o texto do post antes do design.");
    const kn = k, text = instruction.trim(), redo = designs.length > 0, withDrive = useDrive, copy = c.copy;
    setInstruction("");
    void runJob({ label: `Design: ${c.title}`, kind: "design", target: c.id, href: `producao-${c.id}` }, async (step) => {
      try {
        const drive = withDrive ? await bringDriveImages(p, kn, text, { title: c.title, theme: c.theme, hook: c.body?.hook, format: c.format }, step) : { knowledge: kn, note: "", imported: 0 };
        if (drive.note.startsWith("(")) toast.err(drive.note.slice(1, -1));
        const { designs: next, review, concept, lessons } = await generateDesign(p.sample!, skills.data, drive.knowledge, c, copy, fonts, [text, drive.note].filter(Boolean).join("\n"), step);
        step("Salvando o design…");
        const r = await saveDesignToContent(p, c.id, next, redo ? "Design refeito pelo Claude" : "Design gerado pelo Claude", "AI", { designReview: review ?? null, designConcept: concept ? { style: String(concept.style ?? ""), idea: String(concept.idea ?? "") } : null });
        if (lessons?.length) { step("Registrando lições na memória…"); await recordLessons(p, drive.knowledge, lessons, "design").catch(() => 0); }
        return `${next.length} peça(s) · nota final ${review?.score ?? "-"}/10${drive.imported ? ` · ${drive.imported} foto(s) do Drive` : ""}${isApprovedState(r.before) && r.status === "VALIDATION" ? " · voltou para Validação" : ""}`;
      } catch (e) {
        throw new Error((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e));
      }
    });
  }
  async function save() {
    setBusy("save");
    try { const st = await persist(designs, "Design editado", "HUMAN"); toast.ok(st === "VALIDATION" && isApprovedState(c.status) ? "Salvo — o conteúdo voltou para Validação." : "Design salvo."); }
    catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(null); }
  }
  async function download(all: boolean) {
    if (!p.downloads) return toast.err("Esta visualização não permite baixar arquivos. Abra o app no navegador do computador.");
    setBusy(all ? "zip" : "png");
    try {
      const base = slug(c.title);
      if (all && designs.length > 1) {
        const pngs = await Promise.all(designs.map(async (x, i) => ({ name: `${base}-${String(i + 1).padStart(2, "0")}.png`, data: await designToPng(x, files) })));
        await p.downloads.save({ filename: `${base}.zip`, data: await makeZip(pngs) });
      } else {
        await p.downloads.save({ filename: designs.length > 1 ? `${base}-${String(idx + 1).padStart(2, "0")}.png` : `${base}.png`, data: await designToPng(d, files) });
      }
      await audit(p.db, p.userId, "content.design.export", "Content", `Design exportado: "${c.title}"`, { entityId: c.id, clientId: c.clientId });
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "declined") return;
      toast.err(code === "host_unavailable" ? "Este app não salva arquivos. Abra no navegador do computador." : code === "rate_limited" ? "Aguarde um instante e tente de novo." : "Não foi possível exportar a imagem.");
    } finally { setBusy(null); }
  }
  const close = onClose;
  // Textos aprovados desta peça (para trocar um texto do design pelo texto exato da copy)
  const copyTexts = (() => {
    const cp = c.copy; if (!cp) return [] as string[];
    const s = cp.slides?.[idx];
    return [...new Set([s?.title, s?.text, cp.stories?.[idx]?.text, cp.headline, cp.artText, cp.cta].map((x) => (x ?? "").trim()).filter(Boolean))];
  })();

  const fontEntry = fonts.find((f) => f.family === layer?.fontFamily);
  const weights: number[] = fontEntry?.weights ?? (layer?.fontFamily ? extraWeights[layer.fontFamily] : undefined) ?? [300, 400, 500, 600, 700, 800, 900];
  const colors = k?.client.brand?.colors ?? [];
  const num = (label: string, key: keyof DesignLayer, min = -5000, max = 5000) => (
    <Field label={label} id={"ly-" + key}><input id={"ly-" + key} type="number" className="input" min={min} max={max} disabled={ro} value={Number(layer?.[key] ?? 0)} onChange={(e) => setLayer({ [key]: Number(e.target.value) } as Partial<DesignLayer>)} /></Field>
  );
  const colorInput = (label: string, key: "color" | "fill") => (
    <Field label={label} id={"ly-" + key}>
      <div className="row wrap">
        <input id={"ly-" + key} type="color" disabled={ro} value={(layer?.[key] as string) ?? "#000000"} onChange={(e) => setLayer({ [key]: e.target.value.toUpperCase() })} />
        {colors.map((cl) => <button key={cl.hex + cl.name} type="button" className="swatch-chip" title={cl.name} aria-label={`Usar ${cl.name}`} style={{ background: cl.hex }} disabled={ro} onClick={() => setLayer({ [key]: cl.hex })} />)}
      </div>
    </Field>
  );

  return (
    <Modal title={`Design · ${c.title}`} onClose={sequence ? () => setSequence(false) : close} wide dirty={!ro && !sequence && dirty}>
      {sequence && (
        <div className="stack">
          <div className="row between"><strong>{designs.length} peças em sequência</strong><Button small onClick={() => setSequence(false)}>Voltar a editar</Button></div>
          <DesignStrip designs={designs} files={files} selected={-1} large onPick={(i) => { setIdx(i); setSel(null); setSequence(false); }} redraw={fontsReady} />
          <p className="tiny muted">Role para o lado, como no Instagram. Clique numa peça para editá-la.</p>
        </div>
      )}
      {!sequence && <>
      {!k ? <Loading /> : (
        <div className="stack">
          <p className="small muted">{SIZES[c.format].label}. Clique numa camada para selecionar e arraste para mover. Design aprovado que for editado volta para Validação.</p>
          {!ro && p.sample && (
            <div className="row wrap">
              <input className="input grow" aria-label="Orientação para o design" placeholder={designs.length ? "O que mudar? (ex.: foto maior, título mais curto)" : "Orientação opcional (ex.: usar a foto da equipe)"} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
              <label className="check small" title="O Claude olha as fotos do banco (e da pasta do Drive, se houver) e escolhe as que combinam com este post"><input type="checkbox" checked={useDrive} onChange={(e) => setUseDrive(e.target.checked)} /> Claude escolhe as fotos{k.client.driveFolder && p.mcp ? " (banco e Drive)" : ""}</label>
              <Button variant={designs.length ? "secondary" : "primary"} busy={generating} disabled={Boolean(busy) || generating} onClick={generate}>{designs.length ? "Refazer com Claude" : "Gerar design com Claude"}</Button>
            </div>
          )}
          {k && (() => {
            const seen = k.references.filter((r) => r.fileUrl && (r.fileMime ?? "").startsWith("image/")).length;
            const links = k.references.filter((r) => !r.fileUrl && r.url && (r.type === "DESIGN" || r.type === "IMAGE")).length;
            return seen || links ? <p className="tiny muted">Referências visuais: {seen ? `${Math.min(seen, 3)} imagem(ns) vistas pelo Claude` : "nenhuma imagem anexada"}{links ? ` · ${links} só link (o Claude não abre sites — anexe um print em Clientes › Referências)` : ""}</p> : null;
          })()}
          {fonts.length ? (
            <p className="tiny muted">Tipografia da marca: {fonts.map((f) => `${f.family} (${f.weights.join("/")}${f.italic ? ", itálico" : ""})`).join(" · ")}
              {!ro && designs.some((d) => d.layers.some((l) => l.type === "text" && !fonts.some((f) => f.family === l.fontFamily))) && <> · <button className="link" onClick={applyBrandFonts}>aplicar as fontes da marca nos textos</button></>}
            </p>
          ) : <Notice tone="warn">Este cliente não tem fontes na identidade visual. Cadastre a fonte principal (e os arquivos com os pesos) em Clientes › Identidade visual para o design usá-las.</Notice>}
          {generating && <Notice>⏳ {job?.step || "Gerando…"} <span className="muted">— pode fechar esta tela: o trabalho continua e você recebe um aviso quando terminar.</span></Notice>}
          {job?.status === "error" && <Notice tone="bad">A última geração falhou: {job.message}</Notice>}
          {c.designConcept?.style && <p className="small concept-line"><span className="badge badge-accent">{c.designConcept.style}</span> {c.designConcept.idea}</p>}
          {review && (review.summary || review.score) ? (
            <Notice tone={review.firstScore == null ? "info" : review.score >= 8.5 && !review.issues?.length ? "good" : "warn"}>
              {review.firstScore == null
                ? <>Revisão do diretor de arte{review.score ? ` (nota da 1ª versão: ${review.score}/10)` : ""}: {review.summary}</>
                : <><strong>Auditoria: nota final {review.score}/10</strong>{review.score >= 8.5 && !review.issues?.length ? " — aprovada" : " — com pendências"} · 1ª versão {review.firstScore}/10{review.rounds ? `, ${review.rounds} rodada(s) de correção` : ""}. {review.summary}
                  {review.issues?.length ? <ul className="list">{review.issues.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}</>}
            </Notice>
          ) : null}
          {!c.copy && <Notice>Este post ainda não tem texto. Gere ou escreva o conteúdo antes do design.</Notice>}
          {picker && k && (
            // Camada por cima do estúdio (fica visível onde quer que a pessoa esteja rolando)
            <div className="picker-layer" role="dialog" aria-modal="true" aria-label="Escolher" onMouseDown={(e) => e.target === e.currentTarget && setPicker(null)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPicker(null); } }}>
              <div className="picker-box">
                {picker === "icon"
                  ? <IconPicker onPick={addIcon} onClose={() => setPicker(null)} />
                  : <PhotoPicker client={k.client} files={k.files} mode={picker} onPlace={placePhoto} onAdapt={picker === "slide" ? adaptWithPhoto : undefined} onClose={() => setPicker(null)} onUploaded={(f) => setK({ ...k, files: [f, ...k.files] })} />}
              </div>
            </div>
          )}
          {designs.length === 0 ? (
            <div className="stack-sm">
              <p className="small muted">Nenhuma peça ainda.{!p.sample ? " O Claude não está disponível nesta visualização." : ""}</p>
              {!ro && <Button small onClick={() => { const s = SIZES[c.format]; setDesigns([{ id: "d0", name: "Peça 1", width: s.width, height: s.height, background: colors.find((x) => x.role === "neutral")?.hex ?? "#FFFFFF", layers: [] }]); setIdx(0); }}>Começar do zero</Button>}
            </div>
          ) : (
            <div className="split">
              <div className="stack-sm grow-min">
                {designs.length > 1 && (
                  <>
                    <div className="row between small"><span className="muted">{designs.length} peças — clique para editar</span><button className="link" onClick={() => setSequence(true)}>Ver todas em sequência</button></div>
                    <DesignStrip designs={designs} files={files} selected={idx} onPick={(i) => { setIdx(i); setSel(null); }} redraw={fontsReady} />
                  </>
                )}
                {isHtml && d ? (
                  <>
                    <HtmlStage design={d} files={files} selected={selEl} onSelect={setSelEl} onChange={(html) => setD({ ...d, html })} readOnly={ro} />
                    {!ro && p.sample && c.copy && <PieceComment index={idx} total={designs.length} history={c.designNotes ?? []} busy={jobsNow.some((j) => j.status === "running" && j.kind === "design-adjust" && j.target === c.id)} disabled={generating} onSend={(t, all) => void sendComment(t, all)} />}
                  </>
                ) : <>
                <canvas ref={canvas} className="design-canvas" aria-label={`Prévia: ${d?.name}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
                  onDoubleClick={() => { if (ro || !layer) return; if (layer.type === "image") setPicker("layer"); else if (layer.type === "icon") setPicker("icon"); else if (layer.type === "text") document.getElementById("ly-text")?.focus(); }} />
                {!isHtml && !ro && layer && (
                  // Troca rápida do elemento selecionado (sem refazer a peça inteira)
                  <div className="layer-quick" role="toolbar" aria-label="Elemento selecionado">
                    <span className="small"><strong>{layer.type === "text" ? "Texto" : layer.type === "image" ? "Foto" : layer.type === "icon" ? "Ícone" : "Forma"}</strong> selecionado{layer.type === "text" && layer.text ? `: “${layer.text.slice(0, 40)}${layer.text.length > 40 ? "…" : ""}”` : ""}</span>
                    {layer.type === "image" && <Button small variant="primary" onClick={() => setPicker("layer")}>Trocar foto</Button>}
                    {layer.type === "icon" && <Button small variant="primary" onClick={() => setPicker("icon")}>Trocar ícone</Button>}
                    {layer.type === "text" && <Button small variant="primary" onClick={() => document.getElementById("ly-text")?.focus()}>Editar texto</Button>}
                    {layer.type === "text" && copyTexts.length > 0 && (
                      <select className="input input-sm" aria-label="Usar texto da copy" value="" onChange={(e) => e.target.value && setLayer({ text: e.target.value })}>
                        <option value="">Usar texto da copy…</option>
                        {copyTexts.map((t, i) => <option key={i} value={t}>{t.slice(0, 70)}</option>)}
                      </select>
                    )}
                    <Button small variant="ghost" onClick={() => { setD({ ...d!, layers: d!.layers.filter((l) => l.id !== layer.id) }); setSel(null); }}>Remover</Button>
                    <span className="tiny muted">Dica: dois cliques no elemento também trocam.</span>
                  </div>
                )}
                </>}
                <div className="row wrap">
                  {!ro && <Button variant="ghost" disabled={!past.current.length} onClick={undo} title="Desfazer (Ctrl+Z)">↶ Desfazer</Button>}
                  {!ro && <Button variant="ghost" disabled={!future.current.length} onClick={redo} title="Refazer (Ctrl+Shift+Z)">↷ Refazer</Button>}
                  {!ro && dirty && <ConfirmButton variant="ghost" label="Descartar alterações" question="Voltar ao design salvo?" confirmLabel="Descartar" onConfirm={() => { setDesigns(c.designs ?? []); }} />}
                  {!ro && <Button variant="primary" busy={busy === "save"} disabled={!dirty || Boolean(busy)} onClick={save}>{dirty ? "Salvar design" : "Design salvo"}</Button>}
                  {!ro && (c.designHistory?.length ?? 0) > 0 && (
                    <select className="input input-narrow" aria-label="Versões anteriores do design" value="" onChange={(e) => { const h = c.designHistory![Number(e.target.value)]; if (h) { setDesigns(h.designs); setIdx(0); setSel(null); toast.ok("Versão anterior carregada. Salve para manter ou use Desfazer."); } }}>
                      <option value="">Versões anteriores…</option>
                      {[...(c.designHistory ?? [])].map((h, i) => ({ h, i })).reverse().map(({ h, i }) => <option key={i} value={i}>{new Date(h.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {h.note}</option>)}
                    </select>
                  )}
                  {!ro && p.sample && <Button disabled={generating} onClick={() => setPicker("slide")}>Escolher foto para este slide</Button>}
                  <Button busy={busy === "png"} disabled={Boolean(busy)} onClick={() => download(false)}>Baixar PNG</Button>
                  {designs.length > 1 && <Button busy={busy === "zip"} disabled={Boolean(busy)} onClick={() => download(true)}>Baixar todas (ZIP)</Button>}
                </div>
              </div>
              <div className="side stack">
                {isHtml ? (
                  <>
                    <Card title="Textos x copy aprovada">
                      {htmlIssues.length === 0 ? <p className="small text-good">✓ Textos conferem com a copy.</p> : (
                        <div className="text-issues">
                          <pre className="tiny">{issuesText(htmlIssues)}</pre>
                          {!ro && p.sample && <Button small variant="primary" onClick={() => void sendComment(`Corrija SOMENTE estes problemas de texto, mantendo o resto:\n${issuesText(htmlIssues)}`, true)}>Claude corrige os textos</Button>}
                        </div>
                      )}
                    </Card>
                    <Card title="Elemento selecionado" sub={selEl ? undefined : "Clique num elemento da arte para editar. Dois cliques num texto editam direto na arte; arraste para mover."}>
                      {selEl && d ? <HtmlInspector design={d} eid={selEl} fonts={[...fonts.map((f) => f.family), ...Object.keys(BUNDLED_FONTS).filter((x) => !fonts.some((f) => f.family === x))]} brandColors={colors} onChange={(html) => setD({ ...d, html })} onPickPhoto={() => setPicker("layer")} onSelect={setSelEl} readOnly={ro} />
                        : !ro && <div className="row wrap"><Button small onClick={() => setPicker("add")}>+ Foto</Button></div>}
                    </Card>
                  </>
                ) : (
                  <>
                <Card title="Checagem de qualidade" actions={!ro && issues.some((i) => i.fixable) && <Button small variant="primary" onClick={() => autoFix(designs.length === 1)}>Corrigir{designs.length > 1 ? " esta peça" : ""}</Button>}>
                  {issues.length === 0 ? <p className={cx("small", textIssues.length ? "muted" : "text-good")}>{textIssues.length ? "Contraste e margens ok." : "✓ Contraste, margens e textos ok."}</p> : (
                    <ul className="plain-list small quality-list">
                      {issues.map((q, n) => <li key={n}><button className={cx("link", q.severity === "erro" ? "text-bad" : "text-warn")} onClick={() => q.layerId && setSel(q.layerId)}>{q.severity === "erro" ? "●" : "○"} {q.message}</button></li>)}
                    </ul>
                  )}
                  {!ro && designs.length > 1 && issues.length > 0 && <button className="link small" onClick={() => autoFix(true)}>Corrigir todas as peças</button>}
                  {textIssues.length > 0 && (
                    <div className="text-issues">
                      <p className="small"><strong>Textos x copy aprovada</strong></p>
                      <pre className="tiny">{issuesText(textIssues)}</pre>
                      {!ro && p.sample && <Button small variant="primary" busy={jobsNow.some((j) => j.status === "running" && j.kind === "design-text" && j.target === c.id)} onClick={fixTexts}>Claude corrige os textos</Button>}
                    </div>
                  )}
                </Card>
                <Card title="Camadas" actions={!ro && <span className="row"><Button small onClick={() => addLayer("text")}>+ Texto</Button><Button small onClick={() => addLayer("rect")}>+ Forma</Button><Button small onClick={() => addLayer("ellipse")}>+ Círculo</Button><Button small onClick={() => setPicker("add")}>+ Foto</Button><Button small onClick={() => setPicker("icon")}>+ Ícone</Button></span>}>
                  <ul className="plain-list small layer-list">
                    {[...(d?.layers ?? [])].reverse().map((l) => (
                      <li key={l.id}><button className={cx("link", l.id === sel && "strong")} onClick={() => setSel(l.id)}>{l.type === "text" ? "T" : l.type === "rect" ? "▭" : l.type === "ellipse" ? "◯" : "▣"} {l.name}{l.type === "text" && l.text ? ` — ${l.text.slice(0, 24)}` : ""}</button></li>
                    ))}
                  </ul>
                  {!ro && d && (
                    <Field label="Fundo" id="dz-bg"><div className="row wrap"><input id="dz-bg" type="color" value={d.background} onChange={(e) => setD({ ...d, background: e.target.value.toUpperCase() })} />{colors.map((cl) => <button key={"bg" + cl.hex + cl.name} type="button" className="swatch-chip" title={cl.name} aria-label={`Fundo ${cl.name}`} style={{ background: cl.hex }} onClick={() => setD({ ...d, background: cl.hex })} />)}</div></Field>
                  )}
                </Card>
                {layer && (
                  <Card title={`Camada: ${layer.name}`}>
                    <div className="stack-sm">
                      {layer.type === "text" && (
                        <>
                          <Field label="Texto" id="ly-text"><textarea id="ly-text" className="input" rows={3} disabled={ro} value={layer.text ?? ""} onChange={(e) => setLayer({ text: e.target.value })} /></Field>
                          <Field label="Fonte" id="ly-font" hint={fonts.some((f) => f.family === layer.fontFamily) ? undefined : "Fora da identidade visual"}><select id="ly-font" className="input" disabled={ro} value={layer.fontFamily} onChange={(e) => void chooseFont(e.target.value)}>
                            <optgroup label="Identidade visual">{fonts.map((f) => <option key={f.family} value={f.family}>{f.family}{f.role === "primary" ? " (principal)" : f.role === "secondary" ? " (secundária)" : ""}</option>)}</optgroup>
                            <optgroup label="Outras fontes (Google Fonts)">{EXTRA_FONTS.filter((x) => !fonts.some((f) => f.family === x)).map((x) => <option key={x} value={x}>{x}</option>)}</optgroup>
                            {!fonts.some((f) => f.family === layer.fontFamily) && !EXTRA_FONTS.includes(layer.fontFamily ?? "") && <option value={layer.fontFamily}>{layer.fontFamily}</option>}
                          </select></Field>
                          <div className="grid-2">
                            {num("Tamanho", "fontSize", 12, 300)}
                            <Field label="Peso" id="ly-weight"><select id="ly-weight" className="input" disabled={ro} value={layer.fontWeight} onChange={(e) => setLayer({ fontWeight: Number(e.target.value) })}>{Array.from(new Set([...weights, layer.fontWeight ?? 400])).sort((a, z) => a - z).map((w) => <option key={w} value={w}>{weightLabel(w)}{weights.includes(w) ? "" : " — indisponível"}</option>)}</select></Field>
                          </div>
                          <div className="row wrap">
                            {(fontEntry?.italic || layer.fontStyle === "italic") && <label className="check small"><input type="checkbox" disabled={ro} checked={layer.fontStyle === "italic"} onChange={(e) => setLayer({ fontStyle: e.target.checked ? "italic" : "normal" })} /> Itálico</label>}
                            <label className="check small"><input type="checkbox" disabled={ro} checked={Boolean(layer.uppercase)} onChange={(e) => setLayer({ uppercase: e.target.checked })} /> Caixa alta</label>
                          </div>
                          <div className="grid-2">
                            <Field label="Entrelinha" id="ly-lh"><input id="ly-lh" type="number" step={0.05} min={0.8} max={2} className="input" disabled={ro} value={layer.lineHeight ?? 1.15} onChange={(e) => setLayer({ lineHeight: Number(e.target.value) })} /></Field>
                            {num("Espaçamento", "letterSpacing", -10, 40)}
                          </div>
                          <Field label="Alinhamento" id="ly-align"><select id="ly-align" className="input" disabled={ro} value={layer.align} onChange={(e) => setLayer({ align: e.target.value as DesignLayer["align"] })}><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></Field>
                          {colorInput("Cor do texto", "color")}
                        </>
                      )}
                      {layer.type === "icon" && (
                        <>
                          <div className="row"><span className="small grow">Ícone: <strong>{layer.icon}</strong></span>{!ro && <Button small onClick={() => setPicker("icon")}>Trocar ícone…</Button>}</div>
                          {colorInput("Cor do ícone", "color")}
                          <Field label="Espessura do traço" id="ly-sw"><input id="ly-sw" type="range" min={0.5} max={4} step={0.25} disabled={ro} value={layer.strokeWidth ?? 2} onChange={(e) => setLayer({ strokeWidth: Number(e.target.value) })} /></Field>
                        </>
                      )}
                      {(layer.type === "rect" || layer.type === "ellipse") && (
                        <>
                          {!layer.gradient && colorInput("Cor", "fill")}
                          {layer.type === "rect" && num("Arredondamento", "radius", 0, 600)}
                          <label className="check small"><input type="checkbox" disabled={ro} checked={Boolean(layer.gradient)} onChange={(e) => setLayer({ gradient: e.target.checked ? { from: layer.fill ?? "#000000", to: "#000000", angle: 180, fromOpacity: 0, toOpacity: 0.8 } : null })} /> Degradê</label>
                          {layer.gradient && (
                            <div className="stack-sm effect-box">
                              <div className="grid-2">
                                <Field label="De" id="gr-from"><input id="gr-from" type="color" disabled={ro} value={layer.gradient.from} onChange={(e) => setLayer({ gradient: { ...layer.gradient!, from: e.target.value.toUpperCase() } })} /></Field>
                                <Field label="Para" id="gr-to"><input id="gr-to" type="color" disabled={ro} value={layer.gradient.to} onChange={(e) => setLayer({ gradient: { ...layer.gradient!, to: e.target.value.toUpperCase() } })} /></Field>
                                <Field label="Opacidade início" id="gr-fo"><input id="gr-fo" type="range" min={0} max={1} step={0.05} disabled={ro} value={layer.gradient.fromOpacity ?? 1} onChange={(e) => setLayer({ gradient: { ...layer.gradient!, fromOpacity: Number(e.target.value) } })} /></Field>
                                <Field label="Opacidade fim" id="gr-to-op"><input id="gr-to-op" type="range" min={0} max={1} step={0.05} disabled={ro} value={layer.gradient.toOpacity ?? 1} onChange={(e) => setLayer({ gradient: { ...layer.gradient!, toOpacity: Number(e.target.value) } })} /></Field>
                              </div>
                              <Field label="Direção (graus)" id="gr-angle"><input id="gr-angle" type="number" className="input" min={0} max={360} disabled={ro} value={layer.gradient.angle} onChange={(e) => setLayer({ gradient: { ...layer.gradient!, angle: Number(e.target.value) } })} /></Field>
                            </div>
                          )}
                          <label className="check small"><input type="checkbox" disabled={ro} checked={Boolean(layer.stroke)} onChange={(e) => setLayer({ stroke: e.target.checked ? { color: colors[0]?.hex ?? "#000000", width: 4 } : null })} /> Contorno</label>
                          {layer.stroke && (
                            <div className="grid-2 effect-box">
                              <Field label="Cor do contorno" id="st-c"><input id="st-c" type="color" disabled={ro} value={layer.stroke.color} onChange={(e) => setLayer({ stroke: { ...layer.stroke!, color: e.target.value.toUpperCase() } })} /></Field>
                              <Field label="Espessura" id="st-w"><input id="st-w" type="number" className="input" min={1} max={40} disabled={ro} value={layer.stroke.width} onChange={(e) => setLayer({ stroke: { ...layer.stroke!, width: Number(e.target.value) } })} /></Field>
                            </div>
                          )}
                        </>
                      )}
                      {layer.type === "image" && (
                        <>
                          <Field label="Imagem" id="ly-file"><div className="row"><span className="small truncate grow">{files.find((f) => f.id === layer.fileId)?.title ?? "—"}</span>{!ro && <Button small onClick={() => setPicker("layer")}>Trocar foto…</Button>}</div></Field>
                          <Field label="Encaixe" id="ly-fit"><select id="ly-fit" className="input" disabled={ro} value={layer.fit} onChange={(e) => setLayer({ fit: e.target.value as "cover" | "contain" })}><option value="cover">Preencher (corta)</option><option value="contain">Caber inteira</option></select></Field>
                        </>
                      )}
                      {layer.type === "image" && num("Arredondamento", "radius", 0, 600)}
                      <label className="check small"><input type="checkbox" disabled={ro} checked={Boolean(layer.shadow)} onChange={(e) => setLayer({ shadow: e.target.checked ? { color: "#000000", blur: 30, x: 0, y: 12, opacity: 0.35 } : null })} /> Sombra</label>
                      {layer.shadow && (
                        <div className="grid-2 effect-box">
                          <Field label="Desfoque" id="sh-b"><input id="sh-b" type="number" className="input" min={0} max={120} disabled={ro} value={layer.shadow.blur} onChange={(e) => setLayer({ shadow: { ...layer.shadow!, blur: Number(e.target.value) } })} /></Field>
                          <Field label="Deslocamento" id="sh-y"><input id="sh-y" type="number" className="input" min={-80} max={80} disabled={ro} value={layer.shadow.y} onChange={(e) => setLayer({ shadow: { ...layer.shadow!, y: Number(e.target.value) } })} /></Field>
                          <Field label="Intensidade" id="sh-o"><input id="sh-o" type="range" min={0} max={1} step={0.05} disabled={ro} value={layer.shadow.opacity} onChange={(e) => setLayer({ shadow: { ...layer.shadow!, opacity: Number(e.target.value) } })} /></Field>
                          <Field label="Cor" id="sh-c"><input id="sh-c" type="color" disabled={ro} value={layer.shadow.color} onChange={(e) => setLayer({ shadow: { ...layer.shadow!, color: e.target.value.toUpperCase() } })} /></Field>
                        </div>
                      )}
                      <div className="grid-2">{num("X", "x")}{num("Y", "y")}{num("Largura", "w", 10)}{num("Altura", "h", 10)}</div>
                      <Field label="Opacidade" id="ly-op"><input id="ly-op" type="range" min={0} max={1} step={0.05} disabled={ro} value={layer.opacity ?? 1} onChange={(e) => setLayer({ opacity: Number(e.target.value) })} /></Field>
                      {!ro && (
                        <div className="row wrap">
                          <Button small onClick={() => moveLayer(1)}>Trazer para frente</Button>
                          <Button small onClick={() => moveLayer(-1)}>Enviar para trás</Button>
                          <ConfirmButton small variant="ghost" label="Excluir camada" question="Excluir?" confirmLabel="Excluir" onConfirm={() => { setD({ ...d!, layers: d!.layers.filter((l) => l.id !== layer.id) }); setSel(null); }} />
                        </div>
                      )}
                    </div>
                  </Card>
                )}
                {dirty && <Notice>Há alterações não salvas.</Notice>}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      </>}
    </Modal>
  );
}

/** Todas as peças lado a lado (carrossel/stories): miniaturas clicáveis ou a sequência em tamanho maior. */
export function DesignStrip({ designs, files, selected, onPick, large, redraw }: { designs: Design[]; files: ClientFile[]; selected: number; onPick?: (i: number) => void; large?: boolean; redraw?: number }) {
  return (
    <div className={cx("design-strip", large && "design-strip-large")} role="list" aria-label="Peças do design">
      {designs.map((d, i) => <StripItem key={d.id + i} d={d} files={files} i={i} on={i === selected} onPick={onPick} redraw={redraw} />)}
    </div>
  );
}
function StripItem({ d, files, i, on, onPick, redraw }: { d: Design; files: ClientFile[]; i: number; on: boolean; onPick?: (i: number) => void; redraw?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) void drawDesign(ref.current, d, files, null); }, [d, files.length, redraw]);
  return (
    <button role="listitem" className={cx("strip-item", on && "strip-on")} onClick={() => onPick?.(i)} aria-label={`Peça ${i + 1}: ${d.name}`} disabled={!onPick}>
      <canvas ref={ref} />
      <span className="tiny">{String(i + 1).padStart(2, "0")} · {d.name}</span>
    </button>
  );
}

/** Escolha de foto do banco (ou envio do computador) para o slide/camada. */
function PhotoPicker({ client, files, mode, onPlace, onAdapt, onClose, onUploaded }: {
  client: ClientKnowledge["client"]; files: ClientFile[]; mode: "slide" | "layer" | "add";
  onPlace: (f: ClientFile) => void; onAdapt?: (f: ClientFile) => void; onClose: () => void; onUploaded: (f: ClientFile) => void;
}) {
  const { p } = useApp();
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState("");
  const [chosen, setChosen] = useState<ClientFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<"bank" | "unsplash">("bank");
  const photos = files.filter((f) => ["IMAGE", "LOGO", "GRAPHIC_ELEMENT", "TEXTURE", "ICON", "FRAME"].includes(f.kind) && f.mimeType?.startsWith("image/"));
  const folders = Array.from(new Set(photos.map((f) => f.folder).filter(Boolean) as string[]));
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const shown = photos.filter((f) => (!folder || f.folder === folder) && words.every((w) => [f.title, f.aiDescription ?? "", ...(f.tags ?? []), ...(f.aiTags ?? [])].join(" ").toLowerCase().includes(w)));
  async function upload(list: FileList | null) {
    if (!list?.length || !p.assets) return;
    setBusy(true);
    try {
      for (const original of Array.from(list)) {
        const opt = await optimizeImage(original, 2160);
        const up = await uploadAsset(p.assets, opt.file);
        const dims = await imageSize(opt.file);
        const id = newId();
        const doc = clean({ kind: "IMAGE", title: original.name.replace(/\.[^.]+$/, ""), assetId: up.id, url: up.url, mimeType: opt.file.type, size: opt.file.size, width: dims?.width, height: dims?.height, tags: [], aiTags: [], aiStatus: "PENDING", favorite: false, createdAt: now(), createdBy: p.userId });
        await p.db!.doc(`clients/${client.id}/files/${id}`).set(doc);
        const f = { id, ...doc } as unknown as ClientFile;
        onUploaded(f); setChosen(f);
      }
    } catch (e) { toast.err(assetErrorMessage(e, "a foto") ?? dbErrorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Card title={mode === "slide" ? "Escolher foto para este slide" : mode === "layer" ? "Trocar a foto da camada" : "Adicionar foto"} actions={<Button small variant="ghost" onClick={onClose}>Fechar</Button>}>
      <div className="stack-sm">
        {p.mcp && (
          <div className="seg" role="group" aria-label="Origem das fotos">
            <button className={cx("seg-btn", source === "bank" && "seg-on")} aria-pressed={source === "bank"} onClick={() => setSource("bank")}>Banco do cliente</button>
            <button className={cx("seg-btn", source === "unsplash" && "seg-on")} aria-pressed={source === "unsplash"} onClick={() => setSource("unsplash")}>Unsplash</button>
          </div>
        )}
        {source === "unsplash" ? <UnsplashSearch client={client} onImported={(f) => { onUploaded(f); setChosen(f); setSource("bank"); }} /> : <>
        <div className="row wrap">
          <input className="input grow" aria-label="Buscar foto" placeholder="Buscar por nome, descrição ou tag" value={q} onChange={(e) => setQ(e.target.value)} />
          {folders.length > 0 && <select className="input input-narrow" aria-label="Pasta" value={folder} onChange={(e) => setFolder(e.target.value)}><option value="">Todas as pastas</option>{folders.map((f) => <option key={f}>{f}</option>)}</select>}
          {p.assets && <label className={"btn btn-sm" + (busy ? " is-busy" : "")}>{busy ? "Enviando…" : "Enviar do computador"}<input type="file" accept="image/*" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} /></label>}
        </div>
        {shown.length === 0 ? <p className="small muted">Nenhuma foto. Envie do computador ou importe do Drive no Banco de imagens.</p> : (
          <div className="pick-grid">
            {shown.slice(0, 120).map((f) => (
              <button key={f.id} className={cx("pick-item", chosen?.id === f.id && "pick-on")} onClick={() => setChosen(f)} title={f.aiDescription || f.title} aria-label={`Foto ${f.title}`}>
                <img src={f.url} alt={f.aiDescription || f.title} loading="lazy" />
              </button>
            ))}
          </div>
        )}
        </>}
        {chosen && (
          <div className="row wrap pick-actions">
            <span className="small grow">Selecionada: <strong>{chosen.title}</strong>{chosen.aiDescription ? <span className="muted"> — {chosen.aiDescription.slice(0, 90)}</span> : null}{chosen.credit ? <span className="tiny muted"> · {creditText(chosen.credit)}</span> : null}</span>
            {onAdapt && <Button variant="primary" onClick={() => onAdapt(chosen)}>Claude ajusta o slide com esta foto</Button>}
            <Button onClick={() => onPlace(chosen)}>{mode === "slide" ? "Só colocar como fundo" : mode === "layer" ? "Usar nesta camada" : "Adicionar"}</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * Busca no Unsplash: a foto escolhida é baixada (registrando o download), otimizada e entra no banco do cliente
 * com o crédito do fotógrafo; daí em diante funciona como qualquer foto do banco.
 */
function UnsplashSearch({ client, onImported }: { client: ClientKnowledge["client"]; onImported: (f: ClientFile) => void }) {
  const { p } = useApp();
  const [q, setQ] = useState("");
  const [orientation, setOrientation] = useState<"portrait" | "landscape" | "squarish" | "">("portrait");
  const [list, setList] = useState<StockPhoto[] | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [broken, setBroken] = useState<Set<string>>(new Set());
  async function search(next = 1) {
    if (!q.trim() || !p.mcp) return;
    setBusy("search"); setErr("");
    try { const r = await searchPhotos(p.mcp, q.trim(), { orientation: orientation || undefined, perPage: 24, page: next }); setList(next === 1 ? r.photos : [...(list ?? []), ...r.photos]); setTotal(r.total); setPage(next); }
    catch (e) { setErr(unsplashErrorMessage(e)); } finally { setBusy(null); }
  }
  async function use(ph: StockPhoto) {
    if (!p.mcp || !p.assets) return toast.err("Só Editores podem trazer fotos para o banco.");
    setBusy(ph.id); setErr("");
    try {
      const url = await downloadUrl(p.mcp, ph.id);
      let blob: Blob;
      try { const res = await fetch(url.includes("?") ? `${url}&w=2160` : url); if (!res.ok) throw new Error(String(res.status)); blob = await res.blob(); }
      catch { throw new Error("O claude.ai não deixou esta página baixar a foto do Unsplash. Use “Criar no Canva”, que leva as fotos do Unsplash direto para o Canva."); }
      const file = new File([blob], `unsplash-${ph.id}.jpg`, { type: blob.type || "image/jpeg" });
      const opt = await optimizeImage(file, 2160);
      const up = await uploadAsset(p.assets, opt.file);
      const dims = await imageSize(opt.file);
      const id = newId();
      const doc = clean({ kind: "IMAGE", title: (ph.description || "Foto Unsplash").slice(0, 80), assetId: up.id, url: up.url, mimeType: opt.file.type, size: opt.file.size, width: dims?.width, height: dims?.height,
        tags: ["unsplash"], aiTags: [], aiDescription: ph.description, aiStatus: "DONE", favorite: false, folder: "Unsplash",
        credit: { source: "UNSPLASH", author: ph.author, authorUrl: ph.authorUrl, pageUrl: ph.pageUrl, photoId: ph.id }, createdAt: now(), createdBy: p.userId });
      await p.db!.doc(`clients/${client.id}/files/${id}`).set(doc);
      await audit(p.db, p.userId, "file.unsplash", "ClientFile", `Foto do Unsplash adicionada ao banco (${creditText(ph)})`, { entityId: id, clientId: client.id });
      toast.ok(`Foto adicionada ao banco do cliente. ${creditText(ph)}.`);
      onImported({ id, ...doc } as unknown as ClientFile);
    } catch (e) { setErr(e instanceof Error && !(e as { code?: string }).code ? e.message : unsplashErrorMessage(e) ?? assetErrorMessage(e, "a foto") ?? dbErrorMessage(e)); }
    finally { setBusy(null); }
  }
  return (
    <div className="stack-sm">
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void search(1); }}>
        <input className="input grow" aria-label="Buscar no Unsplash" placeholder="Buscar fotos profissionais (ex.: reunião de equipe, salão de beleza)" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input input-narrow" aria-label="Orientação" value={orientation} onChange={(e) => setOrientation(e.target.value as typeof orientation)}>
          <option value="portrait">Vertical</option><option value="squarish">Quadrada</option><option value="landscape">Horizontal</option><option value="">Qualquer</option>
        </select>
        <Button type="submit" busy={busy === "search"} disabled={!q.trim()}>Buscar</Button>
      </form>
      {err && <Notice tone="bad">{err}</Notice>}
      {list && list.length === 0 && <p className="small muted">Nada encontrado. Tente palavras mais simples.</p>}
      {list && list.length > 0 && (
        <>
          <div className="pick-grid">
            {list.map((ph) => (
              <button key={ph.id} className="pick-item stock-item" style={{ background: ph.color }} disabled={Boolean(busy)} onClick={() => void use(ph)} title={`${ph.description}\n${creditText(ph)}`} aria-label={`Usar foto: ${ph.description || ph.id}`}>
                {ph.thumb && !broken.has(ph.id) ? <img src={ph.thumb} alt={ph.description} loading="lazy" onError={() => setBroken((b) => new Set(b).add(ph.id))} /> : <span className="stock-alt">{ph.description || "Foto"}</span>}
                <span className="stock-credit">{busy === ph.id ? "Trazendo…" : ph.author}</span>
              </button>
            ))}
          </div>
          {broken.size > 0 && <p className="tiny muted">As miniaturas não carregaram nesta visualização; as descrições ajudam a escolher.</p>}
          {list.length < total && <Button small variant="ghost" busy={busy === "search"} onClick={() => void search(page + 1)}>Mais fotos</Button>}
        </>
      )}
      <p className="tiny muted">Fotos do Unsplash (licença gratuita). Ao escolher, ela entra no banco do cliente na pasta “Unsplash”, com o crédito do fotógrafo.</p>
    </div>
  );
}

/** Biblioteca de ícones (Lucide) com busca em português. */
function IconPicker({ onPick, onClose }: { onPick: (name: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const names = Object.keys(ICONS).filter((n) => !q || `${n} ${ICONS[n].label}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Card title="Ícones" actions={<Button small variant="ghost" onClick={onClose}>Fechar</Button>}>
      <div className="stack-sm">
        <input className="input" aria-label="Buscar ícone" placeholder="Buscar: agenda, dinheiro, equipe, check…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="icon-grid">
          {names.map((n) => <IconButton key={n} name={n} onPick={onPick} />)}
        </div>
        <p className="tiny muted">Ícones Lucide (licença ISC). Ícones próprios do cliente: envie em Identidade visual › Ícones e use como foto.</p>
      </div>
    </Card>
  );
}
function IconButton({ name, onPick }: { name: string; onPick: (n: string) => void }) {
  const [src, setSrc] = useState("");
  useEffect(() => { void iconImage(name, "#333333", 2).then((img) => setSrc(img.src)); }, [name]);
  return <button className="icon-item" title={ICONS[name].label} aria-label={`Ícone ${ICONS[name].label}`} onClick={() => onPick(name)}>{src && <img src={src} alt="" />}</button>;
}

/** Miniatura de uma peça (capa do post), desenhada com as fontes e fotos do cliente. */
export function DesignThumb({ design, files, redraw, className }: { design: Design; files: ClientFile[]; redraw?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) void drawDesign(ref.current, design, files, null); }, [design, files.length, redraw]);
  return <canvas ref={ref} className={className ?? "thumb-canvas"} aria-hidden="true" />;
}
