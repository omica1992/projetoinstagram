import { statusAfterEdit, isApprovedState } from "@mibia/core/workflow";
import { useApp } from "../app";
import { designFiles, generateDesign } from "../lib/ai";
import type { ClientKnowledge } from "../lib/ai";
import { audit, clean, now } from "../lib/data";
import { drawDesign, designToPng, layerAt, loadBrandFonts, nearestWeight, SIZES, type Design, type DesignLayer, type FontCatalog } from "../lib/design";
import { weightLabel } from "../lib/fonts";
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
  await ref.update(clean({
    designs: next, designAt: now(), status, updatedAt: now(), ...extra,
    versions: [...prev, { n: (prev[prev.length - 1]?.n ?? 0) + 1, at: now(), by: p.userId, source, note: status !== cur.status && isApprovedState(cur.status) ? `${note} (voltou para Validação)` : note, snapshot: { title: cur.title, body: cur.body, copy: cur.copy ?? undefined } }].slice(-20),
  }));
  await audit(p.db, p.userId, "content.design", "Content", `${note}: "${cur.title}"`, { entityId: contentId, clientId: cur.clientId });
  return { status, before: cur.status };
}

/** Estúdio de design de um conteúdo: gera com o Claude, edita as camadas e exporta. */
export function DesignStudio({ content: c, knowledgeFor, onClose }: { content: Content; knowledgeFor: (clientId: string) => Promise<ClientKnowledge>; onClose: () => void }) {
  const { p, skills } = useApp();
  const [k, setK] = useState<ClientKnowledge | null>(null);
  const [designs, setDesigns] = useState<Design[]>(c.designs ?? []);
  const [saved, setSaved] = useState(JSON.stringify(c.designs ?? []));
  const [idx, setIdx] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [fontsReady, setFontsReady] = useState(0);
  const [fonts, setFonts] = useState<FontCatalog>([]);
  const [useDrive, setUseDrive] = useState(true);
  const [sequence, setSequence] = useState(false);
  const review = c.designReview ?? null;
  const jobsNow = useJobs();
  const job = [...jobsNow].reverse().find((j) => j.target === c.id && j.kind === "design");
  const generating = job?.status === "running";
  // Quando o design gerado em segundo plano chega, a tela aberta mostra a versão nova (se não houver edição pendente)
  useEffect(() => {
    const incoming = JSON.stringify(c.designs ?? []);
    if (incoming !== JSON.stringify(designs) && (JSON.stringify(designs) === saved || !designs.length)) { setDesigns(c.designs ?? []); setSaved(incoming); setIdx(0); setSel(null); }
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
  const dirty = JSON.stringify(designs) !== saved;

  useEffect(() => { if (canvas.current && d) void drawDesign(canvas.current, d, files, sel); }, [d, sel, fontsReady, files.length]);
  // Checagem de qualidade ao vivo (contraste, texto cabendo, margens, hierarquia)
  useEffect(() => {
    if (!d || !k) return setIssues([]);
    const t = setTimeout(() => setIssues(checkDesign(d, { files, tones, brand: k.client.brand ?? {}, fonts }).issues), 250);
    return () => clearTimeout(t);
  }, [d, tones, fonts, fontsReady]);
  function autoFix(all: boolean) {
    if (!k) return;
    const opts = { files, tones, brand: k.client.brand ?? {}, fonts, fix: true };
    setDesigns(designs.map((x, i) => (all || i === idx ? checkDesign(x, opts).design : x)));
    toast.ok("Correções aplicadas. Confira e salve.");
  }

  function setD(next: Design) { setDesigns(designs.map((x, i) => (i === idx ? next : x))); }
  function setLayer(patch: Partial<DesignLayer>) { if (d && layer) setD({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? { ...l, ...patch } : l)) }); }
  function addLayer(type: DesignLayer["type"]) {
    if (!d || !k) return;
    const b = k.client.brand ?? {};
    const id = "l" + Date.now().toString(36);
    const base = { id, type, name: type === "text" ? "Texto" : type === "rect" ? "Forma" : type === "ellipse" ? "Círculo" : "Imagem", x: 80, y: 80, w: d.width - 160, h: 200 };
    const l: DesignLayer = type === "text" ? { ...base, text: "Novo texto", fontFamily: fonts[0]?.family || b.primaryFont || "Inter", fontSize: 64, fontWeight: nearestWeight(fonts[0]?.weights, 700), fontStyle: "normal", color: "#111111", align: "left", lineHeight: 1.15 }
      : type === "rect" || type === "ellipse" ? { ...base, ...(type === "ellipse" ? { w: 300, h: 300 } : {}), fill: b.colors?.[0]?.hex ?? "#0D6E5B", radius: 0, opacity: 1 }
      : { ...base, h: d.width - 160, fileId: files[0]?.id, fit: "cover" };
    if (type === "image" && !l.fileId) return toast.err("Este cliente não tem imagens no banco.");
    setD({ ...d, layers: [...d.layers, l] });
    setSel(id);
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
        const { designs: next, review } = await generateDesign(p.sample!, skills.data, drive.knowledge, c, copy, fonts, [text, drive.note].filter(Boolean).join("\n"), step);
        step("Salvando o design…");
        const r = await saveDesignToContent(p, c.id, next, redo ? "Design refeito pelo Claude" : "Design gerado pelo Claude", "AI", { designReview: review ?? null });
        return `${next.length} peça(s)${drive.imported ? ` · ${drive.imported} foto(s) do Drive` : ""}${isApprovedState(r.before) && r.status === "VALIDATION" ? " · voltou para Validação" : ""}`;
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

  const fontEntry = fonts.find((f) => f.family === layer?.fontFamily);
  const weights = fontEntry?.weights ?? [300, 400, 500, 600, 700, 800, 900];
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
    <Modal title={`Design · ${c.title}`} onClose={sequence ? () => setSequence(false) : close} wide>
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
          {fonts.length ? (
            <p className="tiny muted">Tipografia da marca: {fonts.map((f) => `${f.family} (${f.weights.join("/")}${f.italic ? ", itálico" : ""})`).join(" · ")}
              {!ro && designs.some((d) => d.layers.some((l) => l.type === "text" && !fonts.some((f) => f.family === l.fontFamily))) && <> · <button className="link" onClick={applyBrandFonts}>aplicar as fontes da marca nos textos</button></>}
            </p>
          ) : <Notice tone="warn">Este cliente não tem fontes na identidade visual. Cadastre a fonte principal (e os arquivos com os pesos) em Clientes › Identidade visual para o design usá-las.</Notice>}
          {generating && <Notice>⏳ {job?.step || "Gerando…"} <span className="muted">— pode fechar esta tela: o trabalho continua e você recebe um aviso quando terminar.</span></Notice>}
          {job?.status === "error" && <Notice tone="bad">A última geração falhou: {job.message}</Notice>}
          {review && review.summary && <Notice>Revisão do diretor de arte{review.score ? ` (nota da 1ª versão: ${review.score}/10)` : ""}: {review.summary}</Notice>}
          {!c.copy && <Notice>Este post ainda não tem texto. Gere ou escreva o conteúdo antes do design.</Notice>}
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
                <canvas ref={canvas} className="design-canvas" aria-label={`Prévia: ${d?.name}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} />
                <div className="row wrap">
                  {!ro && <Button variant="primary" busy={busy === "save"} disabled={!dirty || Boolean(busy)} onClick={save}>{dirty ? "Salvar design" : "Design salvo"}</Button>}
                  <Button busy={busy === "png"} disabled={Boolean(busy)} onClick={() => download(false)}>Baixar PNG</Button>
                  {designs.length > 1 && <Button busy={busy === "zip"} disabled={Boolean(busy)} onClick={() => download(true)}>Baixar todas (ZIP)</Button>}
                </div>
              </div>
              <div className="side stack">
                <Card title="Checagem de qualidade" actions={!ro && issues.some((i) => i.fixable) && <Button small variant="primary" onClick={() => autoFix(designs.length === 1)}>Corrigir{designs.length > 1 ? " esta peça" : ""}</Button>}>
                  {issues.length === 0 ? <p className="small text-good">✓ Contraste, margens e textos ok.</p> : (
                    <ul className="plain-list small quality-list">
                      {issues.map((q, n) => <li key={n}><button className={cx("link", q.severity === "erro" ? "text-bad" : "text-warn")} onClick={() => q.layerId && setSel(q.layerId)}>{q.severity === "erro" ? "●" : "○"} {q.message}</button></li>)}
                    </ul>
                  )}
                  {!ro && designs.length > 1 && issues.length > 0 && <button className="link small" onClick={() => autoFix(true)}>Corrigir todas as peças</button>}
                </Card>
                <Card title="Camadas" actions={!ro && <span className="row"><Button small onClick={() => addLayer("text")}>+ Texto</Button><Button small onClick={() => addLayer("rect")}>+ Forma</Button><Button small onClick={() => addLayer("ellipse")}>+ Círculo</Button><Button small onClick={() => addLayer("image")}>+ Imagem</Button></span>}>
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
                          <Field label="Fonte" id="ly-font"><select id="ly-font" className="input" disabled={ro} value={layer.fontFamily} onChange={(e) => { const f = fonts.find((x) => x.family === e.target.value); setLayer({ fontFamily: e.target.value, fontWeight: nearestWeight(f?.weights, layer.fontWeight ?? 400), fontStyle: f && !f.italic ? "normal" : layer.fontStyle }); }}>
                            {fonts.map((f) => <option key={f.family} value={f.family}>{f.family}{f.role === "primary" ? " (principal)" : f.role === "secondary" ? " (secundária)" : ""}</option>)}
                            {!fonts.some((f) => f.family === layer.fontFamily) && <option value={layer.fontFamily}>{layer.fontFamily} (fora da identidade)</option>}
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
                          <Field label="Imagem" id="ly-file"><select id="ly-file" className="input" disabled={ro} value={layer.fileId} onChange={(e) => setLayer({ fileId: e.target.value })}>{files.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}</select></Field>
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
