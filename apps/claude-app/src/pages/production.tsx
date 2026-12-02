import { FORMAT_LABELS, FUNNEL_LABELS } from "@mibia/core/planning-base";
import { KANBAN_COLUMNS, statusAfterEdit, validateMove, isApprovedState } from "@mibia/core/workflow";
import { useApp } from "../app";
import { applyReviewFixes, generateCopyAudited, generateDesign, reviewContent } from "../lib/ai";
import { recordLessons } from "../lib/audit";
import { loadBrandFonts, type FontCatalog } from "../lib/design";
import { audit, clean, newId, now } from "../lib/data";
import { loadKnowledge } from "../lib/knowledge";
import type { ClientKnowledge } from "../lib/ai";
import type { Content, ContentStatus, Copy } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { Badge, Button, Card, ConfirmButton, cx, Empty, Field, fmtDate, fmtDateTime, Loading, Modal, type ModalNav, Notice, toast } from "../ui/kit";
import { FORMAT_CLASS } from "./plans";
import { DesignStrip, DesignStudio, DesignThumb } from "./design";
import { useClientAssets } from "./calendar";
import { ClientAvatar } from "../ui/avatar";
import { CanvaButton, canvaForContent } from "../ui/canva";
import { canvaErrorMessage } from "../lib/canva";
import { bringDriveImages } from "./drive";
import { runJob } from "../lib/jobs";
import { useJobs } from "../ui/jobs";
import { useKnowledge } from "../lib/knowledge";
import { designFiles } from "../lib/ai";

const { useState, useEffect } = React;

/** Motivos de rejeição (seção 18) e a preferência que cada um ensina ao Claude. */
export const REJECT_REASONS: Record<string, { label: string; category: string; statement: string }> = {
  TONE_OF_VOICE: { label: "Tom de voz inadequado", category: "tom", statement: "Ajustar o tom de voz ao cadastrado; conteúdo anterior foi rejeitado por tom inadequado" },
  TOO_COMMERCIAL: { label: "Linguagem muito comercial", category: "linguagem", statement: "Evitar linguagem muito comercial ou vendedora" },
  GENERIC: { label: "Conteúdo genérico", category: "temas", statement: "Evitar conteúdo genérico; usar detalhes específicos do negócio do cliente" },
  INCORRECT_INFO: { label: "Informação incorreta", category: "informação", statement: "Não afirmar nada que não esteja na base de conhecimento do cliente" },
  VISUAL_IDENTITY: { label: "Identidade visual inadequada", category: "visual", statement: "Seguir estritamente a paleta, as fontes e o estilo cadastrados" },
  LACK_OF_CREATIVITY: { label: "Falta de criatividade", category: "temas", statement: "Buscar ganchos e abordagens mais criativos e menos óbvios" },
  REPETITIVE: { label: "Abordagem repetitiva", category: "temas", statement: "Evitar abordagens e ganchos repetidos de conteúdos anteriores" },
  OTHER: { label: "Outro motivo", category: "outro", statement: "" },
};

/** O que acontece em cada etapa (aparece no topo de cada coluna). */
const STAGE_HINT: Partial<Record<ContentStatus, string>> = {
  COPY: "Gerar e revisar o texto e a legenda",
  DESIGN: "Criar e ajustar a arte",
  VALIDATION: "Aprovar ou rejeitar (com motivo)",
  APPROVED: "Pronto: mover para programar",
  TO_SCHEDULE: "Publicar e marcar como publicado",
  DONE: "Publicado",
};

const PRIORITY = { LOW: "Baixa", MEDIUM: "Média", HIGH: "Alta", URGENT: "Urgente" } as const;

export function ProductionPage({ openId }: { openId?: string } = {}) {
  const { p, contents, clients, skills } = useApp();
  const [clientFilter, setClientFilter] = useState("");
  const [formatFilter, setFormatFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [open, setOpen] = useState<string | null>(openId ?? null);
  // Visualização: quadro (kanban) ou galeria (todos os posts juntos, para validar as artes)
  const [view, setView] = useState<"board" | "gallery">(() => { try { return localStorage.getItem("mibia.prodView") === "gallery" ? "gallery" : "board"; } catch { return "board"; } });
  const chooseView = (v: "board" | "gallery") => { setView(v); try { localStorage.setItem("mibia.prodView", v); } catch { /* sem armazenamento */ } };
  const [onlyArt, setOnlyArt] = useState(false);
  useEffect(() => { if (openId) setOpen(openId); }, [openId]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);
  const [bulkMsg, setBulkMsg] = useState("");
  const [archivedView, setArchivedView] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const cards = contents.data.filter((c) => KANBAN_COLUMNS.some((k) => k.status === c.status) && (!clientFilter || c.clientId === clientFilter)
    && (!formatFilter || c.format === formatFilter) && (!stageFilter || c.status === stageFilter));
  const gallery = cards.filter((c) => !onlyArt || c.designs?.length).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9") || a.title.localeCompare(b.title));
  const { files: clientFiles, tick: filesTick } = useClientAssets(view === "gallery" ? gallery.filter((c) => c.designs?.length).map((c) => c.clientId) : []);
  if (contents.loading) return <Loading stale={contents.stale} />;
  if (archivedView) return <ArchivedView onBack={() => setArchivedView(false)} />;
  const columns = stageFilter ? KANBAN_COLUMNS.filter((k) => k.status === stageFilter) : KANBAN_COLUMNS;
  const filtering = Boolean(clientFilter || formatFilter || stageFilter);
  const clientName = (id: string) => clients.data.find((c) => c.id === id)?.name ?? "—";

  async function move(c: Content, to: ContentStatus) {
    try {
      validateMove({ from: c.status, to, canApprove: p.canWrite });
      await p.db!.doc(`contents/${c.id}`).update({ status: to, updatedAt: now() });
      await audit(p.db, p.userId, "content.move", "Content", `"${c.title}": ${c.status} → ${to}`, { entityId: c.id, clientId: c.clientId });
    } catch (e) { toast.err(e instanceof Error && e.name === "WorkflowError" ? e.message : dbErrorMessage(e)); }
  }

  const sel = cards.filter((c) => selected.has(c.id));
  const allSelected = cards.length > 0 && sel.length === cards.length;
  // Ações em massa por etapa: cada botão só vale para os cards da etapa certa e mostra quantos serão afetados
  type BulkKind = "copy" | "design" | "canva" | "toDesign" | "toValidation" | "approve" | "toSchedule" | "publish" | "archive";
  const BULK: Record<BulkKind, { label: string; doing: string; applies: (c: Content) => boolean; ai?: boolean; mcp?: boolean }> = {
    copy: { label: "Gerar textos com Claude", doing: "Gerando textos", applies: (c) => (c.status === "COPY" || c.status === "DESIGN") && !c.copy, ai: true },
    design: { label: "Gerar designs com Claude", doing: "Gerando designs", applies: (c) => (c.status === "COPY" || c.status === "DESIGN") && Boolean(c.copy) && !c.designs?.length, ai: true },
    canva: { label: "Gerar designs com Canva", doing: "Criando no Canva", applies: (c) => (c.status === "COPY" || c.status === "DESIGN") && Boolean(c.copy) && !c.canva, ai: true, mcp: true },
    toDesign: { label: "Enviar para Design", doing: "Enviando", applies: (c) => c.status === "COPY" && Boolean(c.copy) },
    toValidation: { label: "Enviar para Validação", doing: "Enviando", applies: (c) => c.status === "DESIGN" },
    approve: { label: "Aprovar", doing: "Aprovando", applies: (c) => c.status === "VALIDATION" },
    toSchedule: { label: "Mover para Programar", doing: "Movendo", applies: (c) => c.status === "APPROVED" },
    publish: { label: "Marcar como publicados", doing: "Marcando", applies: (c) => c.status === "TO_SCHEDULE" },
    archive: { label: "Arquivar", doing: "Arquivando", applies: () => true },
  };
  async function runBulk(kind: BulkKind) {
    const targets = sel.filter(BULK[kind].applies);
    // Gerações com o Claude rodam como tarefa: continuam se a pessoa sair da Produção e avisam ao terminar
    if (BULK[kind].ai) {
      setSelected(new Set());
      toast.ok(`${BULK[kind].label}: ${targets.length} card(s) em andamento. Acompanhe em “Tarefas”, no topo.`);
      void runJob({ label: BULK[kind].label, kind: `bulk-${kind}`, href: "producao" }, async (step) => {
        const ok = await processBulk(kind, targets, (i, c) => step(`${i + 1} de ${targets.length}: ${c.title}`));
        return `${ok} de ${targets.length} card(s).`;
      });
      return;
    }
    setBulk(kind);
    const ok = await processBulk(kind, targets, (i) => setBulkMsg(`${i + 1} de ${targets.length}…`));
    toast.ok(`${BULK[kind].label}: ${ok} de ${targets.length} card(s).`);
    setBulk(null); setBulkMsg(""); setSelected(new Set());
  }

  async function processBulk(kind: BulkKind, targets: Content[], progress: (i: number, c: Content) => void) {
    let ok = 0;
    const fontCache = new Map<string, FontCatalog>();
    for (const [i, c] of targets.entries()) {
      progress(i, c);
      try {
        const ref = p.db!.doc(`contents/${c.id}`);
        if (kind === "canva") {
          const client = clients.data.find((x) => x.id === c.clientId);
          if (!client?.canvaBrandKit) throw new Error(`o cliente ${client?.name ?? ""} ainda não tem kit de marca do Canva — escolha no botão “Criar no Canva” de um post dele.`);
          try { await canvaForContent(p, client, c, { useStock: true }, () => {}); } catch (e) { throw new Error(canvaErrorMessage(e)); }
          await ref.update({ status: "DESIGN", updatedAt: now() });
        } else if (kind === "copy") {
          if (!p.sample) throw new Error("Claude indisponível.");
          await generateForCard(c);
        } else if (kind === "design") {
          if (!p.sample) throw new Error("Claude indisponível.");
          const k = await knowledgeFor(c.clientId);
          if (!fontCache.has(c.clientId)) fontCache.set(c.clientId, await loadBrandFonts(k.client.brand ?? {}, k.files.filter((f) => f.kind === "FONT")));
          // O Claude olha as fotos do banco/Drive e escolhe as do post antes de criar
          const photos = await bringDriveImages(p, k, "", { title: c.title, theme: c.theme, hook: c.body?.hook, format: c.format }).catch(() => ({ knowledge: k, note: "", imported: 0 }));
          const { designs, review, concept, lessons } = await generateDesign(p.sample, skills.data, photos.knowledge, c, c.copy!, fontCache.get(c.clientId)!, photos.note);
          if (lessons?.length) await recordLessons(p, photos.knowledge, lessons, "design").catch(() => 0);
          await ref.update(clean({ designs, designAt: now(), status: "DESIGN", updatedAt: now(), designReview: review ?? null, designConcept: concept ? { style: String(concept.style ?? ""), idea: String(concept.idea ?? "") } : null }));
        } else if (kind === "approve") {
          await ref.update(clean({ status: "APPROVED", approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "APPROVED" }], updatedAt: now() }));
        } else if (kind === "publish") {
          validateMove({ from: c.status, to: "DONE", canApprove: p.canWrite });
          await ref.update(clean({ status: "DONE", publishedAt: now(), updatedAt: now() }));
        } else {
          const to: ContentStatus = kind === "toDesign" ? "DESIGN" : kind === "toValidation" ? "VALIDATION" : kind === "toSchedule" ? "TO_SCHEDULE" : "ARCHIVED";
          if (to !== "ARCHIVED") validateMove({ from: c.status, to, canApprove: p.canWrite });
          await ref.update(to === "ARCHIVED" ? { status: to, archivedAt: now(), archivedFrom: c.status, updatedAt: now() } : { status: to, updatedAt: now() });
        }
        ok++;
      } catch (e) {
        toast.err(`${c.title}: ${(e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error && e.message ? e.message : dbErrorMessage(e)}`);
        if (["not_granted", "rate_limited"].includes((e as { code?: string })?.code ?? "")) break;
      }
    }
    await audit(p.db, p.userId, `content.bulk.${kind}`, "Content", `${BULK[kind].label}: ${ok} card(s)`);
    return ok;
  }

  async function knowledgeFor(clientId: string): Promise<ClientKnowledge> {
    const client = clients.data.find((x) => x.id === clientId);
    if (!client) throw new Error("Cliente não encontrado.");
    return loadKnowledge(p.db!, client, contents.data);
  }
  /** Texto com auditoria: só entrega depois de passar pelas regras (ou de esgotar as correções); os erros da 1ª versão viram lição. */
  async function generateForCard(c: Content, onStep?: (s: string) => void) {
    const knowledge = await knowledgeFor(c.clientId);
    const r = await generateCopyAudited(p.sample!, skills.data, knowledge, c, "", onStep);
    await saveCopy(c, r.copy, "AI", r.review.rounds ? `Copy gerada pelo Claude e corrigida pela auditoria (nota ${r.review.firstScore} → ${r.review.score})` : "Copy gerada pelo Claude");
    await p.db!.doc(`contents/${c.id}`).update(clean({ review: { ...r.review, at: now() } }));
    if (r.lessons.length) { onStep?.("Registrando lições na memória…"); await recordLessons(p, knowledge, r.lessons, "copy").catch(() => 0); }
  }
  async function saveCopy(c: Content, copy: Copy, source: "AI" | "HUMAN", note: string) {
    const prev = c.versions ?? [];
    const status = statusAfterEdit(c.status);
    await p.db!.doc(`contents/${c.id}`).update(clean({
      copy, status, updatedAt: now(), review: null,
      versions: [...prev, { n: (prev[prev.length - 1]?.n ?? 0) + 1, at: now(), by: p.userId, source, note: status !== c.status ? `${note} (voltou para Validação)` : note, snapshot: { title: c.title, body: c.body, copy } }].slice(-20),
    }));
    await audit(p.db, p.userId, "content.copy", "Content", `${note}: "${c.title}"`, { entityId: c.id, clientId: c.clientId });
  }

  const openCard = cards.find((c) => c.id === open) ?? contents.data.find((c) => c.id === open);
  // Navegação ‹ › na ordem em que os cards aparecem (colunas da esquerda para a direita, por data)
  const order = view === "gallery" ? gallery : KANBAN_COLUMNS.flatMap((col) => cards.filter((c) => c.status === col.status).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9")));
  const at = openCard ? order.findIndex((c) => c.id === openCard.id) : -1;
  const cardNav = at < 0 ? undefined : { onPrev: at > 0 ? () => setOpen(order[at - 1].id) : null, onNext: at < order.length - 1 ? () => setOpen(order[at + 1].id) : null, label: `${at + 1} de ${order.length}` };
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Produção</h1><p className="muted">{view === "board" ? "Arraste os cards entre as colunas. Conteúdo aprovado que for editado volta para Validação." : "Todos os posts juntos, com a arte, para validar de uma vez. Clique para abrir e use ‹ › para passar."}</p></div>
        <div className="row wrap">
        <div className="seg" role="group" aria-label="Visualização">
          <button className={cx("seg-btn", view === "board" && "seg-on")} aria-pressed={view === "board"} onClick={() => chooseView("board")}>Quadro</button>
          <button className={cx("seg-btn", view === "gallery" && "seg-on")} aria-pressed={view === "gallery"} onClick={() => chooseView("gallery")}>Galeria</button>
        </div>
        {view === "gallery" && <label className="row small gallery-only"><input type="checkbox" checked={onlyArt} onChange={(e) => setOnlyArt(e.target.checked)} /> Só com arte</label>}
        {p.canWrite && cards.length > 0 && (
          allSelected
            ? <Button small variant="ghost" onClick={() => setSelected(new Set())}>Desmarcar todos</Button>
            : <Button small onClick={() => setSelected(new Set(cards.map((c) => c.id)))}>Selecionar todos ({cards.length})</Button>
        )}
        <select className="input input-narrow" aria-label="Filtrar cliente" value={clientFilter} onChange={(e) => { setClientFilter(e.target.value); setSelected(new Set()); }}>
          <option value="">Todos os clientes</option>
          {clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input input-narrow" aria-label="Filtrar formato" value={formatFilter} onChange={(e) => { setFormatFilter(e.target.value); setSelected(new Set()); }}>
          <option value="">Todos os formatos</option>
          {Object.entries(FORMAT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="input input-narrow" aria-label="Filtrar etapa" value={stageFilter} onChange={(e) => { setStageFilter(e.target.value); setSelected(new Set()); }}>
          <option value="">Todas as etapas</option>
          {KANBAN_COLUMNS.map((k) => <option key={k.status} value={k.status}>{k.label}</option>)}
        </select>
        {filtering && <Button small variant="ghost" onClick={() => { setClientFilter(""); setFormatFilter(""); setStageFilter(""); setSelected(new Set()); }}>Limpar filtros</Button>}
        <Button small variant="ghost" onClick={() => { setArchivedView(true); setSelected(new Set()); }}>🗄 Arquivados ({contents.data.filter((c) => c.status === "ARCHIVED").length})</Button>
        </div>
      </div>
      {sel.length > 0 && p.canWrite && (() => {
        const byStage = KANBAN_COLUMNS.map((k) => ({ label: k.label, n: sel.filter((c) => c.status === k.status).length })).filter((x) => x.n);
        const kinds = (Object.keys(BULK) as BulkKind[]).filter((k) => k !== "archive" && (BULK[k].mcp ? Boolean(p.mcp) : !BULK[k].ai || p.sample) && sel.some(BULK[k].applies));
        return (
          <div className="bulkbar" role="toolbar" aria-label="Ações para os selecionados">
            <div className="stack-xs">
              <strong>{sel.length} selecionado(s)</strong>
              <span className="tiny muted">{byStage.map((x) => `${x.n} em ${x.label}`).join(" · ")}</span>
            </div>
            <div className="row wrap grow">
              {kinds.length === 0 && <span className="small muted">Nenhuma ação de etapa para estes cards.</span>}
              {kinds.map((k, i) => {
                const n = sel.filter(BULK[k].applies).length;
                return <Button key={k} small variant={i === 0 ? "primary" : "secondary"} busy={bulk === k} disabled={Boolean(bulk)} onClick={() => runBulk(k)}>{bulk === k ? `${BULK[k].doing} ${bulkMsg}` : `${BULK[k].label} (${n})`}</Button>;
              })}
            </div>
            <ConfirmButton small variant="ghost" label="Arquivar" question={`Arquivar ${sel.length}?`} confirmLabel="Arquivar" onConfirm={() => runBulk("archive")} />
            <Button small variant="ghost" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
          </div>
        );
      })()}
      {cards.length === 0 ? <Empty title={filtering ? "Nenhum card com esses filtros" : "Nenhum card na produção"}>{filtering ? "Ajuste ou limpe os filtros." : "Aprove um planejamento para os conteúdos aparecerem aqui."}</Empty> : view === "gallery" ? (
        gallery.length === 0 ? <Empty title="Nenhum post com arte">Desmarque “Só com arte” ou gere os designs na etapa de Design.</Empty> : (
          <div className="gallery">
            {gallery.map((c) => {
              const late = c.date && c.date < today && c.status !== "DONE";
              const n = c.designs?.length ?? 0;
              return (
                <article key={c.id} className={cx("gcard", selected.has(c.id) && "kcard-sel")}>
                  <button className="gcard-media" onClick={() => setOpen(c.id)} aria-label={`Abrir ${c.title}`}>
                    {n ? <DesignThumb design={c.designs![0]} files={clientFiles[c.clientId] ?? []} redraw={filesTick} className="gcard-canvas" />
                      : <span className={"gcard-ph " + FORMAT_CLASS[c.format]}><strong>{FORMAT_LABELS[c.format]}</strong><span className="tiny">sem arte ainda</span></span>}
                    {n > 1 && <span className="gcard-count" title={`${n} peças`}>❐ {n}</span>}
                    <span className={cx("calp-stage gcard-stage", `st-${c.status.toLowerCase()}`)}>{KANBAN_COLUMNS.find((k) => k.status === c.status)?.label}</span>
                  </button>
                  <div className="gcard-body">
                    <div className="row between">
                      <span className="row gcard-meta"><ClientAvatar client={clients.data.find((x) => x.id === c.clientId)} size={18} /><span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span></span>
                      {p.canWrite && <input type="checkbox" aria-label={"Selecionar " + c.title} checked={selected.has(c.id)} onChange={() => { const s = new Set(selected); s.has(c.id) ? s.delete(c.id) : s.add(c.id); setSelected(s); }} />}
                    </div>
                    <button className="kcard-title" onClick={() => setOpen(c.id)}>{c.title}</button>
                    <span className={cx("tiny", late ? "text-bad" : "muted")}>{fmtDate(c.date)} · {clientName(c.clientId)}{late ? " · atrasado" : ""}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        <div className={cx("board", stageFilter && "board-single")}>
          {columns.map((col) => {
            const list = cards.filter((c) => c.status === col.status).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
            return (
              <section key={col.status} className={cx("column", dragId && "column-drop")} onDragOver={(e) => { if (p.canWrite) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); const c = cards.find((x) => x.id === dragId); setDragId(null); if (c && c.status !== col.status) void move(c, col.status); }}>
                <header className="column-head">
                  <span className="row" style={{ gap: 6 }}>
                    {p.canWrite && list.length > 0 && <input type="checkbox" aria-label={`Selecionar todos em ${col.label}`} checked={list.every((c) => selected.has(c.id))} onChange={(e) => { const s = new Set(selected); for (const c of list) e.target.checked ? s.add(c.id) : s.delete(c.id); setSelected(s); }} />}
                    {col.label}
                  </span>
                  <span className="tab-count">{list.length}</span>
                </header>
                <p className="column-hint">{STAGE_HINT[col.status]}</p>
                {list.map((c) => {
                  const late = c.date && c.date < today && c.status !== "DONE";
                  return (
                    <article key={c.id} className={cx("kcard", selected.has(c.id) && "kcard-sel")} draggable={p.canWrite} onDragStart={() => setDragId(c.id)} onDragEnd={() => setDragId(null)}>
                      <div className="row between">
                        <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
                        {p.canWrite && <input type="checkbox" aria-label={"Selecionar " + c.title} checked={selected.has(c.id)} onChange={() => { const s = new Set(selected); s.has(c.id) ? s.delete(c.id) : s.add(c.id); setSelected(s); }} />}
                      </div>
                      <button className="kcard-title" onClick={() => setOpen(c.id)}>{c.title}</button>
                      <p className="tiny muted">{clientName(c.clientId)}</p>
                      <div className="row wrap tiny">
                        <span className={late ? "text-bad" : "muted"}>{fmtDate(c.date)}{late ? " · atrasado" : ""}</span>
                        {c.funnelStage && <span className="muted">· {FUNNEL_LABELS[c.funnelStage]}</span>}
                        {c.copy && <Badge tone="good">copy</Badge>}
                        {(c.priority === "HIGH" || c.priority === "URGENT") && <Badge tone="bad">{PRIORITY[c.priority]}</Badge>}
                      </div>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {openCard && <CardModal key={openCard.id} nav={cardNav} content={openCard} onClose={() => setOpen(null)} onMove={move} onGenerate={generateForCard} onSaveCopy={saveCopy} knowledgeFor={knowledgeFor} />}
    </div>
  );
}

function CardModal({ content: c, nav, onClose, onMove, onGenerate, onSaveCopy, knowledgeFor }: {
  nav?: ModalNav; content: Content; onClose: () => void; onMove: (c: Content, to: ContentStatus) => Promise<void>; onGenerate: (c: Content, onStep?: (s: string) => void) => Promise<void>;
  onSaveCopy: (c: Content, copy: Copy, source: "AI" | "HUMAN", note: string) => Promise<void>; knowledgeFor: (clientId: string) => Promise<ClientKnowledge>;
}) {
  const { p, clients, skills, name, go } = useApp();
  // A legenda complementar sugerida no planejamento já entra no conteúdo, pronta para editar
  const initialCopy = (): Copy => ({ ...(c.body?.caption && c.format !== "STORIES" ? { caption: c.body.caption } : {}), ...(c.copy ?? {}) });
  const [copy, setCopy] = useState<Copy>(initialCopy);
  useEffect(() => setCopy(initialCopy()), [c.updatedAt]);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("TOO_COMMERCIAL");
  const [note, setNote] = useState("");
  const [studio, setStudio] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [pubUrl, setPubUrl] = useState("");
  const client = clients.data.find((x) => x.id === c.clientId);
  const ro = !p.canWrite;
  const ref = p.db!.doc(`contents/${c.id}`);

  // Roda como tarefa global: continua com a tela fechada e avisa quando terminar
  function generate() {
    void runJob({ label: `Texto: ${c.title}`, kind: "copy", target: c.id, href: `producao-${c.id}` }, async (step) => {
      step("Claude escrevendo o texto…");
      try { await onGenerate(c, step); return "Copy gerada e auditada."; } catch (e) { throw new Error(sampleErrorMessage(e)); }
    });
  }
  const jobsNow = useJobs();
  const genJob = [...jobsNow].reverse().find((j) => j.target === c.id && j.kind === "copy");
  const generatingCopy = genJob?.status === "running";
  async function review() {
    setBusy("rev");
    try {
      const k = await knowledgeFor(c.clientId);
      const r = await reviewContent(p.sample!, skills.data, k, c, copy);
      await ref.update(clean({ review: { ...r, at: now() } }));
    } catch (e) { toast.err(sampleErrorMessage(e)); } finally { setBusy(null); }
  }
  async function save() {
    setBusy("save");
    const tidy = copy.script?.recordingTips ? { ...copy, script: { ...copy.script, recordingTips: copy.script.recordingTips.map((t) => t.trim()).filter(Boolean) } } : copy;
    try { await onSaveCopy(c, clean(tidy), "HUMAN", "Edição manual da copy"); toast.ok(isApprovedState(c.status) ? "Salvo — o conteúdo voltou para Validação." : "Salvo."); }
    catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(null); }
  }
  async function approve() {
    try {
      await ref.update(clean({ status: "APPROVED", approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "APPROVED" }], updatedAt: now() }));
      await audit(p.db, p.userId, "content.approve", "Content", `"${c.title}" aprovado`, { entityId: c.id, clientId: c.clientId });
      toast.ok("Aprovado.");
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function reject() {
    const r = REJECT_REASONS[reason];
    if (reason === "OTHER" && note.trim().length < 5) return toast.err("Descreva o motivo.");
    try {
      await ref.update(clean({ status: "COPY", approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "REJECTED", reason, note: note.trim() || undefined }], updatedAt: now() }));
      // Aprendizado (seção 18): o motivo vira preferência do cliente; repetir o mesmo motivo reforça o peso
      const statement = reason === "OTHER" ? note.trim() : r.statement + (note.trim() ? ` (${note.trim()})` : "");
      const prefs = await p.db!.collection(`clients/${c.clientId}/preferences`).where("source", "==", "FEEDBACK").get();
      const same = prefs.docs.find((d) => (d.data()?.statement as string)?.startsWith(r.statement || statement));
      if (same && reason !== "OTHER") await p.db!.doc(`clients/${c.clientId}/preferences/${same.id}`).update({ weight: ((same.data()?.weight as number) ?? 1) + 1, active: true });
      else await p.db!.collection(`clients/${c.clientId}/preferences`).add({ category: r.category, statement, source: "FEEDBACK", weight: 1, active: true, createdAt: now() });
      await audit(p.db, p.userId, "content.reject", "Content", `"${c.title}" rejeitado: ${r.label}${note ? ` — ${note}` : ""}`, { entityId: c.id, clientId: c.clientId });
      toast.ok("Rejeitado. O Claude vai considerar esse motivo nas próximas criações deste cliente.");
      setRejecting(false); setNote("");
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function markPublished() {
    const url = pubUrl.trim();
    if (url && !/^https?:\/\//.test(url)) return toast.err("O link precisa começar com https://");
    try {
      validateMove({ from: c.status, to: "DONE", canApprove: p.canWrite });
      await ref.update(clean({ status: "DONE", publishedAt: now(), publishedUrl: url || null, updatedAt: now() }));
      await audit(p.db, p.userId, "content.published", "Content", `"${c.title}" marcado como publicado${url ? ` (${url})` : ""}`, { entityId: c.id, clientId: c.clientId });
      toast.ok("Marcado como publicado."); setPublishing(false); setPubUrl("");
    } catch (e) { toast.err(e instanceof Error && e.name === "WorkflowError" ? e.message : dbErrorMessage(e)); }
  }
  async function archive() {
    try {
      await ref.update({ status: "ARCHIVED", archivedAt: now(), archivedFrom: c.status, updatedAt: now() });
      await audit(p.db, p.userId, "content.archive", "Content", `"${c.title}" arquivado`, { entityId: c.id, clientId: c.clientId });
      toast.ok("Arquivado."); onClose();
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function removeForever() {
    try {
      await ref.delete();
      await audit(p.db, p.userId, "content.delete", "Content", `"${c.title}" excluído definitivamente`, { entityId: c.id, clientId: c.clientId });
      toast.ok("Conteúdo excluído."); onClose();
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function copyCaption() {
    const text = [c.copy?.caption ?? copy.caption, c.copy?.cta && !(c.copy.caption ?? "").includes(c.copy.cta) ? c.copy.cta : "", (c.copy?.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n");
    try { await navigator.clipboard.writeText(text); toast.ok("Legenda copiada."); }
    catch { toast.err("Não foi possível copiar daqui. Selecione o texto da legenda e copie manualmente."); }
  }
  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!comment.trim()) return;
    try { await ref.update(clean({ comments: [...(c.comments ?? []), { id: newId(), at: now(), by: p.userId, text: comment.trim() }] })); setComment(""); }
    catch (err) { toast.err(dbErrorMessage(err)); }
  }
  const b = c.body ?? {};
  const ta = (label: string, value: string | undefined, onChange: (v: string) => void, rows = 3, id = label) => (
    <Field label={label} id={"cp-" + id}><textarea id={"cp-" + id} className="input" rows={rows} disabled={ro} value={value ?? ""} onChange={(e) => onChange(e.target.value)} /></Field>
  );
  if (studio) return <DesignStudio content={c} knowledgeFor={knowledgeFor} onClose={() => setStudio(false)} />;
  return (
    <Modal title={c.title} onClose={onClose} nav={nav} wide dirty={!ro && (JSON.stringify(copy) !== JSON.stringify(initialCopy()) || Boolean(comment.trim()) || Boolean(note.trim()) || Boolean(pubUrl.trim()))}>
      <div className="split">
        <div className="stack grow-min">
          <div className="row wrap">
            <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
            <Badge>{KANBAN_COLUMNS.find((k) => k.status === c.status)?.label ?? c.status}</Badge>
            <span className="small muted">{client?.name} · {fmtDate(c.date)}</span>
          </div>
          <ol className="stepper" aria-label="Etapas do post">
            {KANBAN_COLUMNS.map((k, i) => {
              const cur = KANBAN_COLUMNS.findIndex((x) => x.status === c.status);
              return <li key={k.status} className={cx(i < cur && "step-done", i === cur && "step-on")} aria-current={i === cur ? "step" : undefined}>{k.label}</li>;
            })}
          </ol>
          {!ro && (
            <div className="actionbar" role="toolbar" aria-label="Ações do post">
              <span className="actionbar-label">Próximo passo</span>
              {c.status === "COPY" && !c.copy && p.sample && <Button small variant="primary" busy={generatingCopy} disabled={generatingCopy} onClick={generate}>Gerar texto com Claude</Button>}
              {c.status === "COPY" && c.copy && <Button small variant="primary" onClick={() => onMove(c, "DESIGN")}>Texto pronto: enviar para Design</Button>}
              {c.status === "DESIGN" && !c.designs?.length && <Button small variant="primary" onClick={() => setStudio(true)}>Gerar design</Button>}
              {c.status === "DESIGN" && Boolean(c.designs?.length) && <Button small variant="primary" onClick={() => onMove(c, "VALIDATION")}>Arte pronta: enviar para validação</Button>}
              {c.status === "VALIDATION" && <><Button small variant="primary" onClick={approve}>Aprovar</Button><Button small variant="danger" onClick={() => setRejecting(true)}>Rejeitar</Button></>}
              {c.status === "APPROVED" && <Button small variant="primary" onClick={() => onMove(c, "TO_SCHEDULE")}>Mover para Programar</Button>}
              {c.status === "TO_SCHEDULE" && !publishing && <Button small variant="primary" onClick={() => setPublishing(true)}>Marcar como publicado</Button>}
              {c.status === "DONE" && <span className="small muted">Concluído.</span>}
              {(c.status === "COPY" || c.status === "DESIGN") && c.copy && (c.designs?.length
                ? <Button small onClick={() => setStudio(true)}>Abrir design ({c.designs.length})</Button>
                : c.status === "COPY" ? <Button small onClick={() => setStudio(true)}>Já gerar o design</Button> : null)}
              {!["COPY", "DESIGN"].includes(c.status) && Boolean(c.designs?.length) && <Button small onClick={() => setStudio(true)}>Ver design ({c.designs!.length})</Button>}
              {c.status === "VALIDATION" && p.sample && c.copy && <Button small busy={busy === "rev"} onClick={review}>Revisar com Claude</Button>}
              {c.copy && (["COPY", "DESIGN", "VALIDATION"].includes(c.status) || c.canva) && <CanvaButton content={c} />}
              <span className="actionbar-sep" />
              {(c.copy?.caption || copy.caption) && <Button small variant="ghost" onClick={copyCaption}>Copiar legenda</Button>}
              {c.planId && <Button small variant="ghost" onClick={() => go("plano-" + c.planId)}>Ver no planejamento</Button>}
              <Button small variant="ghost" onClick={() => go("cliente-" + c.clientId)}>Ver cliente</Button>
              <ConfirmButton small variant="ghost" label="Arquivar" question="Arquivar este post?" confirmLabel="Arquivar" onConfirm={archive} />
              <ConfirmButton small variant="ghost" label="Excluir" question="Excluir definitivamente? Não dá para desfazer." confirmLabel="Excluir" onConfirm={removeForever} />
            </div>
          )}
          {publishing && (
            <div className="row wrap">
              <input className="input grow" aria-label="Link da publicação" placeholder="Link do post publicado (opcional)" value={pubUrl} onChange={(e) => setPubUrl(e.target.value)} />
              <Button small variant="primary" onClick={markPublished}>Confirmar publicação</Button>
              <Button small variant="ghost" onClick={() => setPublishing(false)}>Cancelar</Button>
            </div>
          )}
          {c.status === "DONE" && c.publishedAt && <p className="small">Publicado em {fmtDateTime(c.publishedAt)}{c.publishedUrl && <> · <a href={c.publishedUrl} target="_blank" rel="noreferrer">ver post</a></>}</p>}
          <Card title="Briefing">
            <dl className="brief">
              {b.hook && <><dt>Gancho</dt><dd>{b.hook}</dd></>}
              {b.centralMessage && <><dt>Mensagem central</dt><dd>{b.centralMessage}</dd></>}
              {b.approach && <><dt>Abordagem</dt><dd>{b.approach}</dd></>}
              {b.cta && <><dt>CTA</dt><dd>{b.cta}</dd></>}
              {b.outline?.length ? <><dt>Estrutura</dt><dd>{b.outline.join(" → ")}</dd></> : null}
              {b.rationale && <><dt>Justificativa</dt><dd>{b.rationale}</dd></>}
              {b.caption && !c.copy?.caption && <><dt>Legenda sugerida</dt><dd className="pre">{b.caption}</dd></>}
            </dl>
          </Card>
          {Boolean(c.designs?.length) && <ArtPreview content={c} onOpen={() => setStudio(true)} />}
          <Card title="Conteúdo" actions={!ro && p.sample && <Button small variant={c.copy ? "secondary" : "primary"} busy={generatingCopy} disabled={generatingCopy} onClick={generate}>{c.copy ? "Gerar de novo" : "Gerar com Claude"}</Button>}>
            {!c.copy && !ro && <p className="small muted" style={{ marginBottom: 8 }}>Gere com o Claude (usa a base do cliente, os aprendizados e as Skills do formato) ou escreva à mão.</p>}
            <div className="stack-sm">
              <Field label="Chamada principal" id="cp-headline"><input id="cp-headline" className="input" disabled={ro} value={copy.headline ?? ""} onChange={(e) => setCopy({ ...copy, headline: e.target.value })} /></Field>
              {(c.format === "FEED" || c.format === "PHOTO") && ta("Texto da arte", copy.artText, (v) => setCopy({ ...copy, artText: v }), 2)}
              {c.format === "CAROUSEL" && (
                <div className="stack-sm">
                  <span className="label">Slides</span>
                  {(copy.slides ?? []).map((s, i) => (
                    <div key={i} className="slide">
                      <span className="slide-n">{i + 1}</span>
                      <div className="stack-sm grow">
                        <input className="input" aria-label={`Título do slide ${i + 1}`} disabled={ro} value={s.title} onChange={(e) => setCopy({ ...copy, slides: copy.slides!.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                        <textarea className="input" rows={2} aria-label={`Texto do slide ${i + 1}`} disabled={ro} value={s.text} onChange={(e) => setCopy({ ...copy, slides: copy.slides!.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                        {s.visual && <p className="tiny muted">Visual: {s.visual}</p>}
                      </div>
                    </div>
                  ))}
                  {!ro && <Button small onClick={() => setCopy({ ...copy, slides: [...(copy.slides ?? []), { title: "", text: "" }] })}>Adicionar slide</Button>}
                </div>
              )}
              {c.format === "REELS" && <ReelsScript copy={copy} setCopy={setCopy} ro={ro} />}
              {c.format === "STORIES" && (
                <div className="stack-sm">
                  <span className="label">Telas</span>
                  {(copy.stories ?? []).map((s, i) => (
                    <div key={i} className="slide"><span className="slide-n">{i + 1}</span>
                      <div className="stack-sm grow">
                        <textarea className="input" rows={2} aria-label={`Tela ${i + 1}`} disabled={ro} value={s.text} onChange={(e) => setCopy({ ...copy, stories: copy.stories!.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                        <p className="tiny muted">{[s.media && `Mídia: ${s.media}`, s.interaction && `Interação: ${s.interaction}`].filter(Boolean).join(" · ")}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {c.format !== "STORIES" && (
                <Field label="Legenda do post" id="cp-caption" hint="Não repete o texto da arte ou dos slides: aprofunda e conduz ao CTA">
                  <textarea id="cp-caption" className="input" rows={5} disabled={ro} value={copy.caption ?? ""} onChange={(e) => setCopy({ ...copy, caption: e.target.value })} />
                </Field>
              )}
              <div className="grid-2">
                <Field label="CTA" id="cp-cta"><input id="cp-cta" className="input" disabled={ro} value={copy.cta ?? ""} onChange={(e) => setCopy({ ...copy, cta: e.target.value })} /></Field>
                <Field label="Hashtags" id="cp-tags"><input id="cp-tags" className="input" disabled={ro} value={(copy.hashtags ?? []).join(" ")} onChange={(e) => setCopy({ ...copy, hashtags: e.target.value.split(/\s+/).filter(Boolean) })} /></Field>
              </div>
              {!ro && <div className="row"><Button variant="primary" busy={busy === "save"} onClick={save}>Salvar conteúdo</Button></div>}
            </div>
          </Card>
          <Card title="Comentários">
            <ul className="plain-list small">{(c.comments ?? []).map((m) => <li key={m.id}><strong>{name(m.by)}</strong> <span className="tiny muted">{fmtDateTime(m.at)}</span><p>{m.text}</p></li>)}</ul>
            {!ro && <form onSubmit={addComment} className="row" style={{ marginTop: 8 }}><input className="input grow" aria-label="Novo comentário" placeholder="Escreva um comentário" value={comment} onChange={(e) => setComment(e.target.value)} /><Button type="submit">Comentar</Button></form>}
          </Card>
        </div>
        <div className="side stack">
          {!ro && (
            <Card title="Etapa">
              <select className="input" aria-label="Mover para" value={c.status} onChange={(e) => void onMove(c, e.target.value as ContentStatus)}>
                {KANBAN_COLUMNS.map((k) => <option key={k.status} value={k.status}>{k.label}</option>)}
              </select>
              <div className="grid-2" style={{ marginTop: 8 }}>
                <Field label="Data" id="cm-date"><input id="cm-date" type="date" className="input" value={c.date ?? ""} onChange={(e) => ref.update({ date: e.target.value, updatedAt: now() }).catch((er) => toast.err(dbErrorMessage(er)))} /></Field>
                <Field label="Prioridade" id="cm-prio"><select id="cm-prio" className="input" value={c.priority ?? "MEDIUM"} onChange={(e) => ref.update({ priority: e.target.value }).catch((er) => toast.err(dbErrorMessage(er)))}>{Object.entries(PRIORITY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              </div>
              <p className="small" style={{ marginTop: 8 }}>Responsável: <strong>{name(c.assigneeId)}</strong> {c.assigneeId !== p.userId && <button className="link" onClick={() => ref.update({ assigneeId: p.userId }).catch((er) => toast.err(dbErrorMessage(er)))}>Assumir</button>}</p>
            </Card>
          )}
          {c.status === "VALIDATION" && !ro && rejecting && (
            <Card title="Rejeitar">
              {(
                <div className="stack-sm">
                  <Field label="Motivo" id="rj-reason"><select id="rj-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REJECT_REASONS).map(([v, r]) => <option key={v} value={v}>{r.label}</option>)}</select></Field>
                  <Field label="Detalhes" id="rj-note"><textarea id="rj-note" className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="O que deve mudar" /></Field>
                  <div className="row"><Button variant="danger" onClick={reject}>Rejeitar e ensinar o Claude</Button><Button variant="ghost" onClick={() => setRejecting(false)}>Cancelar</Button></div>
                </div>
              )}
            </Card>
          )}
          {p.sample && !ro && c.copy && (
            <Card title="Revisão do Claude" actions={<Button small busy={busy === "rev"} onClick={review}>{c.review ? "Revisar de novo" : "Revisar"}</Button>}>
              {c.review ? (
                <div className="stack-sm small">
                  <p><strong>Nota final {c.review.score}/10</strong> {c.review.approved ? <Badge tone="good">aprovado na auditoria</Badge> : <Badge tone="bad">pendências</Badge>}{c.review.firstScore != null && c.review.rounds ? <span className="muted"> · 1ª versão {c.review.firstScore}/10, corrigida em {c.review.rounds} rodada(s)</span> : null}</p>
                  {c.review.issues.length === 0 ? <p className="muted">Nada a corrigir.</p> : <ReviewFixes key={c.review.at} content={c} copy={copy} knowledgeFor={knowledgeFor} onApplied={(next, n) => onSaveCopy(c, next, "AI", `Revisão: ${n} correção(ões) aprovada(s) aplicada(s)`)} />}
                </div>
              ) : <p className="small muted">Peça uma revisão de marca, tom e palavras proibidas antes de validar.</p>}
            </Card>
          )}
          <Card title="Aprovações">
            {(c.approvals ?? []).length === 0 ? <p className="small muted">Nenhuma ainda.</p> : (
              <ul className="plain-list small">{c.approvals!.map((a, i) => <li key={i}>{a.decision === "APPROVED" ? <Badge tone="good">Aprovado</Badge> : <Badge tone="bad">Rejeitado</Badge>} {name(a.by)}{a.byClient && <> <Badge tone="warn">cliente</Badge></>} · {fmtDateTime(a.at)}{a.version ? ` · versão ${a.version}` : ""}{a.reason && <p className="muted">{REJECT_REASONS[a.reason]?.label}{a.note ? ` — ${a.note}` : ""}</p>}{!a.reason && a.note && <p className="muted">{a.target === "COPY" ? "Ajustar o texto" : a.target === "DESIGN" ? "Ajustar a arte" : ""}{a.target ? " — " : ""}{a.note}</p>}</li>)}</ul>
            )}
          </Card>
          <Card title="Histórico"><ul className="plain-list tiny">{[...(c.versions ?? [])].reverse().map((v) => <li key={v.n}>v{v.n} · {v.source === "AI" ? "Claude" : name(v.by)} · {v.note} · {fmtDateTime(v.at)}</li>)}</ul></Card>
          {ro && <Notice>Acesso só de leitura.</Notice>}
        </div>
      </div>
    </Modal>
  );
}

/** Roteiro de Reels: gancho, duração, narração completa e cenas editáveis. */
function ReelsScript({ copy, setCopy, ro }: { copy: Copy; setCopy: (c: Copy) => void; ro: boolean }) {
  const sc = { hook: "", scenes: [], ...copy.script } as NonNullable<Copy["script"]>;
  const set = (patch: Partial<NonNullable<Copy["script"]>>) => setCopy({ ...copy, script: { ...sc, ...patch } });
  const scenes = sc.scenes ?? [];
  const setScene = (i: number, patch: Partial<(typeof scenes)[number]>) => set({ scenes: scenes.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const total = scenes.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  const words = (sc.narration ?? "").trim().split(/\s+/).filter(Boolean).length;
  return (
    <div className="stack-sm">
      <div className="grid-2">
        <Field label="Gancho (0–3s)" id="cp-hook"><input id="cp-hook" className="input" disabled={ro} value={sc.hook ?? ""} onChange={(e) => set({ hook: e.target.value })} /></Field>
        <Field label="Duração total (segundos)" id="cp-duration" hint={scenes.length ? `Soma das cenas: ${total}s${sc.duration && total !== sc.duration ? " — diferente da duração total" : ""}` : undefined}>
          <input id="cp-duration" type="number" min={3} max={180} className="input input-narrow" disabled={ro} value={sc.duration ?? ""} onChange={(e) => set({ duration: e.target.value === "" ? undefined : Number(e.target.value) })} />
        </Field>
      </div>
      <Field label="Narração" id="cp-narration" hint={words ? `${words} palavras · cerca de ${Math.round(words / 2.5)}s falando em ritmo normal` : "Texto corrido, do jeito que será falado"}>
        <textarea id="cp-narration" className="input" rows={5} disabled={ro} value={sc.narration ?? ""} onChange={(e) => set({ narration: e.target.value })} />
      </Field>
      <span className="label">Roteiro (cenas)</span>
      {scenes.map((s, i) => (
        <div key={i} className="slide">
          <span className="slide-n">{i + 1}</span>
          <div className="stack-sm grow">
            <div className="row wrap">
              <label className="small row" style={{ gap: 4 }}>Duração <input type="number" min={1} max={60} className="input input-tiny" aria-label={`Duração da cena ${i + 1}`} disabled={ro} value={s.seconds ?? ""} onChange={(e) => setScene(i, { seconds: Number(e.target.value) || 0 })} />s</label>
              {!ro && <span className="row" style={{ marginLeft: "auto" }}>
                <Button small variant="ghost" disabled={i === 0} onClick={() => { const n = [...scenes]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set({ scenes: n }); }}>↑</Button>
                <Button small variant="ghost" disabled={i === scenes.length - 1} onClick={() => { const n = [...scenes]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; set({ scenes: n }); }}>↓</Button>
                <Button small variant="ghost" onClick={() => set({ scenes: scenes.filter((_, j) => j !== i) })}>Remover</Button>
              </span>}
            </div>
            <textarea className="input" rows={2} aria-label={`Fala da cena ${i + 1}`} placeholder="Fala / narração da cena" disabled={ro} value={s.narration ?? ""} onChange={(e) => setScene(i, { narration: e.target.value })} />
            <textarea className="input" rows={2} aria-label={`Imagem da cena ${i + 1}`} placeholder="O que aparece e como gravar" disabled={ro} value={s.visual ?? ""} onChange={(e) => setScene(i, { visual: e.target.value })} />
            <input className="input" aria-label={`Texto na tela da cena ${i + 1}`} placeholder="Texto na tela" disabled={ro} value={s.onScreenText ?? ""} onChange={(e) => setScene(i, { onScreenText: e.target.value })} />
          </div>
        </div>
      ))}
      {!ro && <Button small onClick={() => set({ scenes: [...scenes, { seconds: 3, narration: "", visual: "", onScreenText: "" }] })}>Adicionar cena</Button>}
      <Field label="Áudio / trilha" id="cp-audio"><input id="cp-audio" className="input" disabled={ro} value={sc.audio ?? ""} onChange={(e) => set({ audio: e.target.value })} /></Field>
      <Field label="Dicas de gravação" id="cp-tips" hint="Uma por linha"><textarea id="cp-tips" className="input" rows={3} disabled={ro} value={(sc.recordingTips ?? []).join("\n")} onChange={(e) => set({ recordingTips: e.target.value.split("\n") })} /></Field>
    </div>
  );
}

/** Itens arquivados: filtros por cliente, data e busca; restaurar ou excluir definitivamente (um a um ou em massa). */
function ArchivedView({ onBack }: { onBack: () => void }) {
  const { p, contents, clients } = useApp();
  const [client, setClient] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [dateField, setDateField] = useState<"date" | "archivedAt">("date");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const clientName = (id: string) => clients.data.find((c) => c.id === id)?.name ?? "—";
  const when = (c: Content) => (dateField === "date" ? c.date ?? "" : (c.archivedAt ?? c.updatedAt ?? "").slice(0, 10));
  const all = contents.data.filter((c) => c.status === "ARCHIVED");
  const rows = all
    .filter((c) => (!client || c.clientId === client) && (!from || when(c) >= from) && (!to || (when(c) && when(c) <= to)) && (!q || `${c.title} ${c.theme ?? ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.archivedAt ?? b.updatedAt ?? "").localeCompare(a.archivedAt ?? a.updatedAt ?? ""));
  const sel = rows.filter((c) => selected.has(c.id));
  const allSel = rows.length > 0 && sel.length === rows.length;
  const STATUS = Object.fromEntries(KANBAN_COLUMNS.map((k) => [k.status, k.label])) as Record<string, string>;
  const restoreTo = (c: Content): ContentStatus => (c.archivedFrom && c.archivedFrom !== "ARCHIVED" ? c.archivedFrom : c.planId && !c.copy ? "IDEA" : "COPY");

  async function run(kind: "restore" | "delete", list: Content[]) {
    setBusy(kind);
    let ok = 0;
    for (const c of list) {
      try {
        const ref = p.db!.doc(`contents/${c.id}`);
        if (kind === "restore") await ref.update({ status: restoreTo(c), archivedAt: null, archivedFrom: null, updatedAt: now() });
        else await ref.delete();
        ok++;
      } catch (e) { toast.err(`${c.title}: ${dbErrorMessage(e)}`); }
    }
    await audit(p.db, p.userId, kind === "restore" ? "content.restore" : "content.delete", "Content", `${kind === "restore" ? "Restaurados" : "Excluídos definitivamente"}: ${ok} conteúdo(s)${list.length === 1 ? ` ("${list[0].title}")` : ""}`);
    toast.ok(`${kind === "restore" ? "Restaurado(s)" : "Excluído(s)"}: ${ok}.`);
    setSelected(new Set()); setBusy(null);
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <button className="link small" onClick={onBack}>← Produção</button>
          <h1>Arquivados</h1>
          <p className="muted">Posts arquivados saem do Kanban e do planejamento, mas ficam guardados aqui. Restaure para voltar à etapa em que estavam ou exclua definitivamente.</p>
        </div>
      </div>
      <div className="row wrap">
        <input className="input grow" aria-label="Buscar arquivados" placeholder="Buscar por título ou tema" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input input-narrow" aria-label="Filtrar cliente" value={client} onChange={(e) => setClient(e.target.value)}>
          <option value="">Todos os clientes</option>
          {clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="input input-narrow" aria-label="Filtrar pela data" value={dateField} onChange={(e) => setDateField(e.target.value as "date" | "archivedAt")}>
          <option value="date">Data do post</option>
          <option value="archivedAt">Data em que foi arquivado</option>
        </select>
        <label className="small row" style={{ gap: 4 }}>De <input type="date" className="input" aria-label="Data inicial" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="small row" style={{ gap: 4 }}>Até <input type="date" className="input" aria-label="Data final" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {(client || from || to || q) && <Button small variant="ghost" onClick={() => { setClient(""); setFrom(""); setTo(""); setQ(""); }}>Limpar filtros</Button>}
      </div>
      {p.canWrite && sel.length > 0 && (
        <div className="bulkbar" role="toolbar" aria-label="Ações para os arquivados selecionados">
          <strong>{sel.length} selecionado(s)</strong>
          <Button small variant="primary" busy={busy === "restore"} disabled={Boolean(busy)} onClick={() => run("restore", sel)}>Restaurar</Button>
          <ConfirmButton small variant="danger" label="Excluir definitivamente" question={`Excluir ${sel.length} conteúdo(s)? Não dá para desfazer.`} confirmLabel="Excluir" onConfirm={() => run("delete", sel)} />
          <Button small variant="ghost" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
        </div>
      )}
      {rows.length === 0 ? <Empty title={all.length ? "Nada com esses filtros" : "Nenhum item arquivado"}>{all.length ? "Ajuste os filtros." : "Quando você arquivar um post, ele aparece aqui."}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr>
              {p.canWrite && <th><input type="checkbox" aria-label="Selecionar todos os arquivados" checked={allSel} onChange={() => setSelected(allSel ? new Set() : new Set(rows.map((c) => c.id)))} /></th>}
              <th>Data do post</th><th>Post</th><th>Formato</th><th>Cliente</th><th>Estava em</th><th>Arquivado em</th>{p.canWrite && <th></th>}
            </tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                {p.canWrite && <td><input type="checkbox" aria-label={"Selecionar " + c.title} checked={selected.has(c.id)} onChange={() => { const n = new Set(selected); n.has(c.id) ? n.delete(c.id) : n.add(c.id); setSelected(n); }} /></td>}
                <td className="mono small nowrap">{fmtDate(c.date)}</td>
                <td><strong>{c.title}</strong>{c.theme && <div className="small muted">{c.theme}</div>}</td>
                <td><span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span></td>
                <td className="small">{clientName(c.clientId)}</td>
                <td className="small">{c.archivedFrom === "IDEA" ? "Planejamento" : STATUS[c.archivedFrom ?? ""] ?? "—"}</td>
                <td className="small nowrap">{c.archivedAt ? fmtDateTime(c.archivedAt) : "—"}</td>
                {p.canWrite && (
                  <td className="nowrap">
                    <Button small variant="ghost" disabled={Boolean(busy)} onClick={() => run("restore", [c])}>Restaurar</Button>
                    <ConfirmButton small variant="ghost" label="Excluir" question="Excluir definitivamente?" confirmLabel="Excluir" onConfirm={() => run("delete", [c])} />
                  </td>
                )}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="small muted">{rows.length} de {all.length} arquivado(s).</p>
    </div>
  );
}

/** Arte do post: todas as peças juntas (carrossel em sequência). */
function ArtPreview({ content: c, onOpen }: { content: Content; onOpen: () => void }) {
  const k = useKnowledge(c.clientId);
  const [ready, setReady] = useState(0);
  useEffect(() => {
    if (!k.knowledge) return;
    void loadBrandFonts(k.knowledge.client.brand ?? {}, k.files.filter((f) => f.kind === "FONT")).then(() => setReady((n) => n + 1));
  }, [k.knowledge?.client.id, k.files.length]);
  return (
    <Card title={`Arte${(c.designs?.length ?? 0) > 1 ? ` · ${c.designs!.length} peças` : ""}`} actions={<Button small onClick={onOpen}>Abrir design</Button>}>
      <DesignStrip designs={c.designs ?? []} files={designFiles(k.files)} selected={-1} large onPick={() => onOpen()} redraw={ready} />
    </Card>
  );
}

/**
 * Correções sugeridas pela revisão: a equipe escolhe quais aplicar, pode reescrever cada orientação
 * e aprova; o Claude mexe só nesses pontos e a copy vira uma nova versão.
 */
function ReviewFixes({ content: c, copy, knowledgeFor, onApplied }: { content: Content; copy: Copy; knowledgeFor: (clientId: string) => Promise<ClientKnowledge>; onApplied: (next: Copy, n: number) => Promise<void> }) {
  const { p, skills } = useApp();
  const issues = c.review?.issues ?? [];
  const [on, setOn] = useState<boolean[]>(() => issues.map(() => true));
  const [fix, setFix] = useState<string[]>(() => issues.map((i) => i.fix));
  const [busy, setBusy] = useState(false);
  const chosen = issues.map((i, n) => ({ ...i, fix: fix[n] })).filter((_, n) => on[n] && fix[n]?.trim());
  async function apply() {
    if (!chosen.length) return toast.err("Marque ao menos uma correção.");
    setBusy(true);
    try {
      const k = await knowledgeFor(c.clientId);
      const next = await applyReviewFixes(p.sample!, skills.data, k, c, copy, chosen);
      await onApplied(clean(next), chosen.length);
      // A revisão guarda o que já foi aplicado (sai da lista)
      const rest = issues.filter((_, n) => !(on[n] && fix[n]?.trim()));
      await p.db!.doc(`contents/${c.id}`).update(clean({ review: { ...c.review!, issues: rest, approved: !rest.some((x) => x.severity === "blocking"), appliedAt: now() } }));
      toast.ok(`${chosen.length} correção(ões) aplicada(s). Confira o texto (o anterior fica no Histórico).`);
    } catch (e) { toast.err((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : dbErrorMessage(e)); }
    finally { setBusy(false); }
  }
  return (
    <div className="stack-sm review-fixes">
      <p className="tiny muted">Marque o que quer corrigir e ajuste a orientação se quiser. O Claude muda só esses pontos.</p>
      {issues.map((i, n) => (
        <div key={n} className={cx("review-fix", !on[n] && "review-fix-off", i.severity === "blocking" && "review-fix-block")}>
          <label className="row review-fix-head"><input type="checkbox" checked={on[n]} onChange={(e) => setOn(on.map((v, j) => (j === n ? e.target.checked : v)))} />
            <span><strong>{i.field}</strong>{i.severity === "blocking" && <> <Badge tone="bad">bloqueio</Badge></>} — {i.problem}</span></label>
          <textarea className="input" rows={2} aria-label={`Correção ${n + 1}`} value={fix[n]} disabled={!on[n]} onChange={(e) => setFix(fix.map((v, j) => (j === n ? e.target.value : v)))} />
        </div>
      ))}
      <div className="row"><Button small variant="primary" busy={busy} disabled={busy || !chosen.length} onClick={apply}>Aprovar e aplicar {chosen.length} correção(ões)</Button></div>
    </div>
  );
}
