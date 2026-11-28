import { statusAfterEdit, isApprovedState } from "@mibia/core/workflow";
import { useApp } from "../app";
import { designFiles, generateDesign } from "../lib/ai";
import type { ClientKnowledge } from "../lib/ai";
import { audit, clean, now } from "../lib/data";
import { drawDesign, designToPng, fontFamilies, layerAt, loadBrandFonts, SIZES, type Design, type DesignLayer } from "../lib/design";
import type { ClientFile, Content } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { makeZip } from "../lib/zip";
import { Button, Card, ConfirmButton, cx, Field, Loading, Modal, Notice, toast } from "../ui/kit";

const { useState, useEffect, useRef } = React;

function slug(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 50) || "design";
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const ro = !p.canWrite;

  useEffect(() => {
    knowledgeFor(c.clientId).then(async (kn) => {
      setK(kn);
      await loadBrandFonts(kn.client.brand ?? {}, kn.files.filter((f) => f.kind === "FONT"));
      await document.fonts?.ready;
      setFontsReady((n) => n + 1);
    }).catch((e) => toast.err(dbErrorMessage(e)));
  }, [c.clientId]);

  const files: ClientFile[] = k ? designFiles(k.files) : [];
  const d = designs[idx];
  const layer = d?.layers.find((l) => l.id === sel) ?? null;
  const dirty = JSON.stringify(designs) !== saved;

  useEffect(() => { if (canvas.current && d) void drawDesign(canvas.current, d, files, sel); }, [d, sel, fontsReady, files.length]);

  function setD(next: Design) { setDesigns(designs.map((x, i) => (i === idx ? next : x))); }
  function setLayer(patch: Partial<DesignLayer>) { if (d && layer) setD({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? { ...l, ...patch } : l)) }); }
  function addLayer(type: DesignLayer["type"]) {
    if (!d || !k) return;
    const b = k.client.brand ?? {};
    const id = "l" + Date.now().toString(36);
    const base = { id, type, name: type === "text" ? "Texto" : type === "rect" ? "Forma" : "Imagem", x: 80, y: 80, w: d.width - 160, h: 200 };
    const l: DesignLayer = type === "text" ? { ...base, text: "Novo texto", fontFamily: b.primaryFont || "Inter", fontSize: 64, fontWeight: 700, color: "#111111", align: "left", lineHeight: 1.15 }
      : type === "rect" ? { ...base, fill: b.colors?.[0]?.hex ?? "#0D6E5B", radius: 0, opacity: 1 }
      : { ...base, h: d.width - 160, fileId: files[0]?.id, fit: "cover" };
    if (type === "image" && !l.fileId) return toast.err("Este cliente não tem imagens no banco.");
    setD({ ...d, layers: [...d.layers, l] });
    setSel(id);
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
    const status = c.status === "COPY" && next.length ? "DESIGN" : statusAfterEdit(c.status);
    const prev = c.versions ?? [];
    await p.db!.doc(`contents/${c.id}`).update(clean({
      designs: next, designAt: now(), status, updatedAt: now(),
      versions: [...prev, { n: (prev[prev.length - 1]?.n ?? 0) + 1, at: now(), by: p.userId, source, note: status !== c.status && isApprovedState(c.status) ? `${note} (voltou para Validação)` : note, snapshot: { title: c.title, body: c.body, copy: c.copy ?? undefined } }].slice(-20),
    }));
    await audit(p.db, p.userId, "content.design", "Content", `${note}: "${c.title}"`, { entityId: c.id, clientId: c.clientId });
    setSaved(JSON.stringify(next));
    return status;
  }

  async function generate() {
    if (!k) return;
    if (!c.copy) return toast.err("Gere ou escreva o texto do post antes do design.");
    setBusy("gen");
    try {
      const next = await generateDesign(p.sample!, skills.data, k, c, c.copy, instruction.trim());
      setDesigns(next); setIdx(0); setSel(null);
      const st = await persist(next, designs.length ? "Design refeito pelo Claude" : "Design gerado pelo Claude", "AI");
      toast.ok(isApprovedState(c.status) && st === "VALIDATION" ? "Design gerado — o conteúdo voltou para Validação." : "Design gerado. Ajuste o que quiser e salve.");
      setInstruction("");
    } catch (e) { toast.err((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e)); }
    finally { setBusy(null); }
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

  const fonts = k ? fontFamilies(k.client.brand ?? {}, k.files.filter((f) => f.kind === "FONT")) : [];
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
    <Modal title={`Design · ${c.title}`} onClose={close} wide>
      {!k ? <Loading /> : (
        <div className="stack">
          <p className="small muted">{SIZES[c.format].label}. Clique numa camada para selecionar e arraste para mover. Design aprovado que for editado volta para Validação.</p>
          {!ro && p.sample && (
            <div className="row wrap">
              <input className="input grow" aria-label="Orientação para o design" placeholder={designs.length ? "O que mudar? (ex.: foto maior, título mais curto)" : "Orientação opcional (ex.: usar a foto da equipe)"} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
              <Button variant={designs.length ? "secondary" : "primary"} busy={busy === "gen"} disabled={Boolean(busy)} onClick={generate}>{designs.length ? "Refazer com Claude" : "Gerar design com Claude"}</Button>
            </div>
          )}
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
                  <div className="row wrap" role="tablist" aria-label="Peças">
                    {designs.map((x, i) => <button key={x.id + i} role="tab" aria-selected={i === idx} className={cx("chip", i === idx && "chip-on")} onClick={() => { setIdx(i); setSel(null); }}>{i + 1}. {x.name}</button>)}
                  </div>
                )}
                <canvas ref={canvas} className="design-canvas" aria-label={`Prévia: ${d?.name}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} />
                <div className="row wrap">
                  {!ro && <Button variant="primary" busy={busy === "save"} disabled={!dirty || Boolean(busy)} onClick={save}>{dirty ? "Salvar design" : "Design salvo"}</Button>}
                  <Button busy={busy === "png"} disabled={Boolean(busy)} onClick={() => download(false)}>Baixar PNG</Button>
                  {designs.length > 1 && <Button busy={busy === "zip"} disabled={Boolean(busy)} onClick={() => download(true)}>Baixar todas (ZIP)</Button>}
                </div>
              </div>
              <div className="side stack">
                <Card title="Camadas" actions={!ro && <span className="row"><Button small onClick={() => addLayer("text")}>+ Texto</Button><Button small onClick={() => addLayer("rect")}>+ Forma</Button><Button small onClick={() => addLayer("image")}>+ Imagem</Button></span>}>
                  <ul className="plain-list small layer-list">
                    {[...(d?.layers ?? [])].reverse().map((l) => (
                      <li key={l.id}><button className={cx("link", l.id === sel && "strong")} onClick={() => setSel(l.id)}>{l.type === "text" ? "T" : l.type === "rect" ? "▭" : "▣"} {l.name}{l.type === "text" && l.text ? ` — ${l.text.slice(0, 24)}` : ""}</button></li>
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
                          <Field label="Fonte" id="ly-font"><select id="ly-font" className="input" disabled={ro} value={layer.fontFamily} onChange={(e) => setLayer({ fontFamily: e.target.value })}>{Array.from(new Set([layer.fontFamily, ...fonts, "Inter", "Georgia", "Arial"].filter(Boolean) as string[])).map((f) => <option key={f}>{f}</option>)}</select></Field>
                          <div className="grid-2">
                            {num("Tamanho", "fontSize", 12, 300)}
                            <Field label="Peso" id="ly-weight"><select id="ly-weight" className="input" disabled={ro} value={layer.fontWeight} onChange={(e) => setLayer({ fontWeight: Number(e.target.value) })}>{[300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></Field>
                          </div>
                          <Field label="Alinhamento" id="ly-align"><select id="ly-align" className="input" disabled={ro} value={layer.align} onChange={(e) => setLayer({ align: e.target.value as DesignLayer["align"] })}><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></Field>
                          {colorInput("Cor do texto", "color")}
                        </>
                      )}
                      {layer.type === "rect" && <>{colorInput("Cor", "fill")}{num("Arredondamento", "radius", 0, 600)}</>}
                      {layer.type === "image" && (
                        <>
                          <Field label="Imagem" id="ly-file"><select id="ly-file" className="input" disabled={ro} value={layer.fileId} onChange={(e) => setLayer({ fileId: e.target.value })}>{files.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}</select></Field>
                          <Field label="Encaixe" id="ly-fit"><select id="ly-fit" className="input" disabled={ro} value={layer.fit} onChange={(e) => setLayer({ fit: e.target.value as "cover" | "contain" })}><option value="cover">Preencher (corta)</option><option value="contain">Caber inteira</option></select></Field>
                        </>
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
    </Modal>
  );
}
