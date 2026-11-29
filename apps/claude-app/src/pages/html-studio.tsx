import { BUNDLED_FONTS, loadBundledFont, resolveHtml, sanitizeHtml, tagElements } from "../lib/html-design";
import type { Design } from "../lib/design";
import type { ClientFile } from "../lib/model";
import { Button, cx, Field } from "../ui/kit";

const { useEffect, useRef, useState } = React;

/** Lê/altera um elemento da peça pelo data-eid, sem mexer no resto. */
export function updateElement(html: string, eid: string, fn: (el: HTMLElement) => void): string {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const el = doc.querySelector(`[data-eid="${eid}"]`) as HTMLElement | null;
  if (!el) return html;
  fn(el);
  return tagElements(sanitizeHtml(doc.getElementById("__root")!.innerHTML));
}
export function readElement(html: string, eid: string | null): HTMLElement | null {
  if (!eid) return null;
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  return doc.querySelector(`[data-eid="${eid}"]`) as HTMLElement | null;
}
/** Limpa o que o editor colocou (src resolvido, marcação de seleção/edição) antes de salvar. */
function cleanEdited(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("img[data-file]").forEach((i) => i.removeAttribute("src"));
  copy.querySelectorAll("[contenteditable]").forEach((e) => e.removeAttribute("contenteditable"));
  copy.querySelectorAll(".__sel").forEach((e) => e.classList.remove("__sel"));
  copy.querySelectorAll("[class='']").forEach((e) => e.removeAttribute("class"));
  return tagElements(sanitizeHtml(copy.innerHTML));
}
function families(html: string) {
  const out = new Set<string>();
  html.replace(/font-family\s*:\s*([^;"]+)/gi, (_, f) => (out.add(String(f).split(",")[0].trim().replace(/^['"]|['"]$/g, "").replace(/&quot;/g, "")), ""));
  return [...out];
}

/**
 * Palco da arte em HTML: mostra a peça ao vivo (Shadow DOM isolado), seleciona elementos com clique,
 * edita texto com duplo clique e move elementos arrastando.
 */
export function HtmlStage({ design, files, selected, onSelect, onChange, readOnly }: {
  design: Design; files: ClientFile[]; selected: string | null; onSelect: (eid: string | null) => void; onChange: (html: string) => void; readOnly: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const editing = useRef<HTMLElement | null>(null);
  const drag = useRef<{ el: HTMLElement; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const html = design.html ?? "";

  useEffect(() => {
    const ro = new ResizeObserver(() => { if (box.current) setScale(Math.min(1, box.current.clientWidth / design.width)); });
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [design.width]);
  useEffect(() => { for (const f of families(html)) if (BUNDLED_FONTS[f]) void loadBundledFont(f); }, [html]);
  useEffect(() => {
    if (!host.current || editing.current) return;
    const sr = host.current.shadowRoot ?? host.current.attachShadow({ mode: "open" });
    sr.innerHTML = `<style>*{box-sizing:border-box}.__sel{outline:${Math.ceil(3 / scale)}px solid #024bad!important;outline-offset:${Math.ceil(2 / scale)}px}[contenteditable]{outline:${Math.ceil(3 / scale)}px dashed #f2bd24!important;cursor:text}.__root{cursor:${readOnly ? "default" : "pointer"}}</style>` +
      `<div class="__root" style="position:relative;width:${design.width}px;height:${design.height}px;overflow:hidden;background:${design.background};font-family:Poppins,sans-serif;transform:scale(${scale});transform-origin:0 0">${resolveHtml(html, files)}</div>`;
    if (selected) sr.querySelector(`[data-eid="${selected}"]`)?.classList.add("__sel");
  }, [html, files, scale, selected, design.width, design.height, design.background]);

  const rootEl = () => host.current?.shadowRoot?.querySelector(".__root") as HTMLElement | null;
  const target = (e: React.PointerEvent | React.MouseEvent) => (e.nativeEvent.composedPath().find((n) => n instanceof HTMLElement && n.dataset?.eid) as HTMLElement | undefined) ?? null;

  function commitEdit() {
    const el = editing.current; if (!el) return;
    editing.current = null;
    el.removeAttribute("contenteditable");
    const root = rootEl(); if (root) onChange(cleanEdited(root));
  }
  function onPointerDown(e: React.PointerEvent) {
    if (editing.current) { if (target(e) !== editing.current) commitEdit(); else return; }
    const el = target(e);
    onSelect(el?.dataset.eid ?? null);
    if (!el || readOnly) return;
    const pos = getComputedStyle(el).position;
    if (pos !== "absolute") return;
    drag.current = { el, x: e.clientX, y: e.clientY, left: parseFloat(el.style.left) || el.offsetLeft, top: parseFloat(el.style.top) || el.offsetTop, moved: false };
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current; if (!d) return;
    const dx = (e.clientX - d.x) / scale, dy = (e.clientY - d.y) / scale;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    d.el.style.left = `${Math.round(d.left + dx)}px`; d.el.style.top = `${Math.round(d.top + dy)}px`;
  }
  function onPointerUp() {
    const d = drag.current; drag.current = null;
    if (d?.moved) { const root = rootEl(); if (root) onChange(cleanEdited(root)); }
  }
  function onDoubleClick(e: React.MouseEvent) {
    if (readOnly) return;
    const el = target(e);
    if (!el || el.tagName === "IMG" || el.closest("svg") || !el.textContent?.trim()) return;
    editing.current = el;
    el.setAttribute("contenteditable", "true");
    el.focus();
  }
  return (
    <div ref={box} className="html-stage" style={{ height: design.height * scale }}>
      <div ref={host} style={{ width: design.width * scale, height: design.height * scale }} aria-label={`Prévia: ${design.name}`} role="img"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => (drag.current = null)}
        onDoubleClick={onDoubleClick} onBlur={commitEdit} onKeyDown={(e) => { if (e.key === "Escape" && editing.current) { e.stopPropagation(); commitEdit(); } }} />
    </div>
  );
}

const px = (v: string | null | undefined) => (v ? Math.round(parseFloat(v)) || 0 : 0);
const toHex = (c: string) => {
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (m) return "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
  return /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : "#000000";
};

/** Propriedades do elemento selecionado (posição, tamanho, texto, cor, fonte, foto). */
export function HtmlInspector({ design, eid, fonts, brandColors, onChange, onPickPhoto, onSelect, readOnly }: {
  design: Design; eid: string; fonts: string[]; brandColors: { name: string; hex: string }[]; onChange: (html: string) => void; onPickPhoto: () => void; onSelect: (eid: string | null) => void; readOnly: boolean;
}) {
  const html = design.html ?? "";
  const el = readElement(html, eid);
  if (!el) return <p className="small muted">Clique num elemento da arte.</p>;
  const st = el.style;
  const isImg = el.tagName === "IMG";
  const hasText = !isImg && !el.closest("svg") && Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
  const set = (fn: (e: HTMLElement) => void) => onChange(updateElement(html, eid, fn));
  const num = (label: string, prop: string, step = 1) => (
    <Field label={label} id={`he-${prop}`}><input id={`he-${prop}`} type="number" step={step} className="input" disabled={readOnly} value={px(st.getPropertyValue(prop))} onChange={(e) => set((x) => x.style.setProperty(prop, `${e.target.value}px`))} /></Field>
  );
  const parent = el.parentElement?.closest("[data-eid]") as HTMLElement | null;
  const kind = isImg ? "Foto/logo" : el.tagName === "svg" ? "Ilustração (SVG)" : hasText ? "Texto" : "Forma/bloco";
  const famNow = (st.fontFamily || "").split(",")[0].replace(/['"]/g, "").trim();
  return (
    <div className="stack-sm">
      <div className="row between"><strong className="small">{kind}</strong>{parent && <button className="link tiny" onClick={() => onSelect(parent.dataset.eid ?? null)}>Selecionar o bloco de fora</button>}</div>
      {hasText && <p className="tiny muted">Dois cliques no texto da arte para editar direto nela.</p>}
      {isImg && !readOnly && <Button small variant="primary" onClick={onPickPhoto}>Trocar foto…</Button>}
      {st.position === "absolute" && <div className="grid-2">{num("Esquerda", "left")}{num("Topo", "top")}{num("Largura", "width")}{num("Altura", "height")}</div>}
      {hasText && (
        <>
          <div className="grid-2">
            {num("Tamanho", "font-size")}
            <Field label="Peso" id="he-weight"><select id="he-weight" className="input" disabled={readOnly} value={st.fontWeight || ""} onChange={(e) => set((x) => (x.style.fontWeight = e.target.value))}><option value="">—</option>{[100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></Field>
          </div>
          <Field label="Fonte" id="he-font"><select id="he-font" className="input" disabled={readOnly} value={famNow} onChange={(e) => set((x) => (x.style.fontFamily = `'${e.target.value}'`))}><option value="">(herdada)</option>{fonts.map((f) => <option key={f} value={f}>{f}</option>)}</select></Field>
          <Field label="Cor do texto" id="he-color">
            <div className="row wrap"><input id="he-color" type="color" disabled={readOnly} value={toHex(st.color || "#000000")} onChange={(e) => set((x) => (x.style.color = e.target.value))} />
              {brandColors.map((c) => <button key={c.hex + c.name} type="button" className="swatch-chip" title={c.name} aria-label={`Texto ${c.name}`} style={{ background: c.hex }} disabled={readOnly} onClick={() => set((x) => (x.style.color = c.hex))} />)}</div>
          </Field>
          <Field label="Alinhamento" id="he-align"><select id="he-align" className="input" disabled={readOnly} value={st.textAlign || ""} onChange={(e) => set((x) => (x.style.textAlign = e.target.value))}><option value="">—</option><option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option></select></Field>
        </>
      )}
      {!hasText && !isImg && el.tagName !== "svg" && (
        <Field label="Cor de fundo" id="he-bg">
          <div className="row wrap"><input id="he-bg" type="color" disabled={readOnly} value={toHex(st.backgroundColor || "#000000")} onChange={(e) => set((x) => (x.style.backgroundColor = e.target.value))} />
            {brandColors.map((c) => <button key={"bg" + c.hex + c.name} type="button" className="swatch-chip" title={c.name} aria-label={`Fundo ${c.name}`} style={{ background: c.hex }} disabled={readOnly} onClick={() => set((x) => { x.style.background = ""; x.style.backgroundColor = c.hex; })} />)}</div>
        </Field>
      )}
      <Field label="Opacidade" id="he-op"><input id="he-op" type="range" min={0} max={1} step={0.05} disabled={readOnly} value={st.opacity === "" ? 1 : Number(st.opacity)} onChange={(e) => set((x) => (x.style.opacity = e.target.value))} /></Field>
      {!readOnly && <div className="row wrap">
        <Button small variant="ghost" onClick={() => set((x) => (x.style.zIndex = String((Number(x.style.zIndex) || 0) + 1)))}>Trazer para frente</Button>
        <Button small variant="ghost" onClick={() => set((x) => (x.style.zIndex = String((Number(x.style.zIndex) || 0) - 1)))}>Mandar para trás</Button>
        <Button small variant="ghost" onClick={() => { onChange(updateElement(html, eid, (x) => x.remove())); onSelect(null); }}>Remover</Button>
      </div>}
    </div>
  );
}

/** Comentário por imagem: o pedido vai para o Claude, que ajusta só esta peça (ou todas, se marcado). */
export function PieceComment({ index, total, history, busy, disabled, onSend }: {
  index: number; total: number; history: { at: string; text: string; piece: number | null; status?: string }[]; busy: boolean; disabled: boolean; onSend: (text: string, all: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const mine = history.filter((h) => h.piece === index || h.piece === null).slice(-5).reverse();
  return (
    <div className="piece-comment">
      <label className="small" htmlFor={"pc-" + index}><strong>Comentário {total > 1 ? `para a imagem ${index + 1}` : "para esta arte"}</strong> <span className="muted">— o Claude ajusta só {all ? "todas as imagens do post" : total > 1 ? "esta imagem" : "esta arte"}</span></label>
      <textarea id={"pc-" + index} className="input" rows={2} placeholder="Ex.: troque a foto por uma da equipe, aumente o título, deixe o fundo mais claro, tire o selo" value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} />
      <div className="row wrap">
        {total > 1 && <label className="row small piece-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Aplicar em todas as imagens do post</label>}
        <span className="grow" />
        <Button small variant="primary" busy={busy} disabled={disabled || busy || text.trim().length < 3} onClick={() => { onSend(text.trim(), all); setText(""); }}>Pedir ajuste</Button>
      </div>
      {mine.length > 0 && (
        <ul className="plain-list tiny piece-history">
          {mine.map((h, i) => <li key={i} className={cx(h.status === "error" && "text-bad")}><span className="muted">{new Date(h.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{h.piece === null && total > 1 ? " · todas" : ""}:</span> {h.text}{h.status === "running" ? " ⏳" : h.status === "error" ? " (falhou)" : " ✓"}</li>)}
        </ul>
      )}
    </div>
  );
}
