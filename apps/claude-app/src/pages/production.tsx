import { FORMAT_LABELS, FUNNEL_LABELS } from "@mibia/core/planning-base";
import { KANBAN_COLUMNS, statusAfterEdit, validateMove, isApprovedState } from "@mibia/core/workflow";
import { useApp } from "../app";
import { generateCopy, reviewContent } from "../lib/ai";
import { audit, clean, newId, now } from "../lib/data";
import { loadKnowledge } from "../lib/knowledge";
import type { ClientKnowledge } from "../lib/ai";
import type { Content, ContentStatus, Copy } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { Badge, Button, Card, ConfirmButton, cx, Empty, Field, fmtDate, fmtDateTime, Loading, Modal, Notice, toast } from "../ui/kit";
import { FORMAT_CLASS } from "./plans";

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

const PRIORITY = { LOW: "Baixa", MEDIUM: "Média", HIGH: "Alta", URGENT: "Urgente" } as const;

export function ProductionPage() {
  const { p, contents, clients, skills } = useApp();
  const [clientFilter, setClientFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);
  const [bulkMsg, setBulkMsg] = useState("");
  if (contents.loading) return <Loading stale={contents.stale} />;
  const today = new Date().toISOString().slice(0, 10);
  const cards = contents.data.filter((c) => KANBAN_COLUMNS.some((k) => k.status === c.status) && (!clientFilter || c.clientId === clientFilter));
  const clientName = (id: string) => clients.data.find((c) => c.id === id)?.name ?? "—";

  async function move(c: Content, to: ContentStatus) {
    try {
      validateMove({ from: c.status, to, canApprove: p.canWrite });
      await p.db!.doc(`contents/${c.id}`).update({ status: to, updatedAt: now() });
      await audit(p.db, p.userId, "content.move", "Content", `"${c.title}": ${c.status} → ${to}`, { entityId: c.id, clientId: c.clientId });
    } catch (e) { toast.err(e instanceof Error && e.name === "WorkflowError" ? e.message : dbErrorMessage(e)); }
  }

  const sel = cards.filter((c) => selected.has(c.id));
  async function runBulk(kind: "copy" | "approve" | "archive" | "design") {
    setBulk(kind);
    let ok = 0;
    for (const [i, c] of sel.entries()) {
      setBulkMsg(`${i + 1} de ${sel.length}…`);
      try {
        if (kind === "copy") {
          if (!p.sample) throw new Error("Claude indisponível.");
          await generateForCard(c);
        } else if (kind === "approve") {
          if (c.status !== "VALIDATION") continue;
          await p.db!.doc(`contents/${c.id}`).update(clean({ status: "APPROVED", approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "APPROVED" }], updatedAt: now() }));
        } else if (kind === "design") {
          validateMove({ from: c.status, to: "DESIGN", canApprove: p.canWrite });
          await p.db!.doc(`contents/${c.id}`).update({ status: "DESIGN", updatedAt: now() });
        } else {
          await p.db!.doc(`contents/${c.id}`).update({ status: "ARCHIVED", updatedAt: now() });
        }
        ok++;
      } catch (e) {
        toast.err(`${c.title}: ${(e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error && e.message ? e.message : dbErrorMessage(e)}`);
        if (["not_granted", "rate_limited"].includes((e as { code?: string })?.code ?? "")) break;
      }
    }
    await audit(p.db, p.userId, `content.bulk.${kind}`, "Content", `Ação em massa (${kind}) em ${ok} card(s)`);
    toast.ok(`${ok} card(s) processados.`);
    setBulk(null); setBulkMsg(""); setSelected(new Set());
  }

  async function knowledgeFor(clientId: string): Promise<ClientKnowledge> {
    const client = clients.data.find((x) => x.id === clientId);
    if (!client) throw new Error("Cliente não encontrado.");
    return loadKnowledge(p.db!, client, contents.data);
  }
  async function generateForCard(c: Content) {
    const knowledge = await knowledgeFor(c.clientId);
    const copy = await generateCopy(p.sample!, skills.data, knowledge, c);
    await saveCopy(c, copy, "AI", "Copy gerada pelo Claude");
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
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Produção</h1><p className="muted">Arraste os cards entre as colunas. Conteúdo aprovado que for editado volta para Validação.</p></div>
        <select className="input input-narrow" aria-label="Filtrar cliente" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
          <option value="">Todos os clientes</option>
          {clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {sel.length > 0 && p.canWrite && (
        <div className="bulkbar">
          <strong>{sel.length} selecionado(s)</strong>
          {p.sample && <Button small variant="primary" busy={bulk === "copy"} disabled={Boolean(bulk)} onClick={() => runBulk("copy")}>{bulk === "copy" ? `Gerando ${bulkMsg}` : "Gerar copies com Claude"}</Button>}
          <Button small disabled={Boolean(bulk)} onClick={() => runBulk("design")}>Mover para Design</Button>
          <Button small disabled={Boolean(bulk)} onClick={() => runBulk("approve")}>Aprovar os em Validação</Button>
          <ConfirmButton small variant="ghost" label="Arquivar" question={`Arquivar ${sel.length}?`} confirmLabel="Arquivar" onConfirm={() => runBulk("archive")} />
          <Button small variant="ghost" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
        </div>
      )}
      {cards.length === 0 ? <Empty title="Nenhum card na produção">Aprove um planejamento para os conteúdos aparecerem aqui.</Empty> : (
        <div className="board">
          {KANBAN_COLUMNS.map((col) => {
            const list = cards.filter((c) => c.status === col.status).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
            return (
              <section key={col.status} className={cx("column", dragId && "column-drop")} onDragOver={(e) => { if (p.canWrite) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); const c = cards.find((x) => x.id === dragId); setDragId(null); if (c && c.status !== col.status) void move(c, col.status); }}>
                <header className="column-head"><span>{col.label}</span><span className="tab-count">{list.length}</span></header>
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
      {openCard && <CardModal content={openCard} onClose={() => setOpen(null)} onMove={move} onGenerate={generateForCard} onSaveCopy={saveCopy} knowledgeFor={knowledgeFor} />}
    </div>
  );
}

function CardModal({ content: c, onClose, onMove, onGenerate, onSaveCopy, knowledgeFor }: {
  content: Content; onClose: () => void; onMove: (c: Content, to: ContentStatus) => Promise<void>; onGenerate: (c: Content) => Promise<void>;
  onSaveCopy: (c: Content, copy: Copy, source: "AI" | "HUMAN", note: string) => Promise<void>; knowledgeFor: (clientId: string) => Promise<ClientKnowledge>;
}) {
  const { p, clients, skills, name } = useApp();
  // A legenda complementar sugerida no planejamento já entra no conteúdo, pronta para editar
  const initialCopy = (): Copy => ({ ...(c.body?.caption && c.format !== "STORIES" ? { caption: c.body.caption } : {}), ...(c.copy ?? {}) });
  const [copy, setCopy] = useState<Copy>(initialCopy);
  useEffect(() => setCopy(initialCopy()), [c.updatedAt]);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("TOO_COMMERCIAL");
  const [note, setNote] = useState("");
  const client = clients.data.find((x) => x.id === c.clientId);
  const ro = !p.canWrite;
  const ref = p.db!.doc(`contents/${c.id}`);

  async function generate() {
    setBusy("gen");
    try { await onGenerate(c); toast.ok("Copy gerada."); } catch (e) { toast.err(sampleErrorMessage(e)); } finally { setBusy(null); }
  }
  async function review() {
    setBusy("rev");
    try {
      const k = await knowledgeFor(c.clientId);
      const r = await reviewContent(p.sample!, skills.data, k, { ...c, copy });
      await ref.update(clean({ review: { ...r, at: now() } }));
    } catch (e) { toast.err(sampleErrorMessage(e)); } finally { setBusy(null); }
  }
  async function save() {
    setBusy("save");
    try { await onSaveCopy(c, clean(copy), "HUMAN", "Edição manual da copy"); toast.ok(isApprovedState(c.status) ? "Salvo — o conteúdo voltou para Validação." : "Salvo."); }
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
  return (
    <Modal title={c.title} onClose={onClose} wide>
      <div className="split">
        <div className="stack grow-min">
          <div className="row wrap">
            <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
            <Badge>{KANBAN_COLUMNS.find((k) => k.status === c.status)?.label ?? c.status}</Badge>
            <span className="small muted">{client?.name} · {fmtDate(c.date)}</span>
          </div>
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
          <Card title="Conteúdo" actions={!ro && p.sample && <Button small variant={c.copy ? "secondary" : "primary"} busy={busy === "gen"} onClick={generate}>{c.copy ? "Gerar de novo" : "Gerar com Claude"}</Button>}>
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
              {c.format === "REELS" && (
                <div className="stack-sm">
                  <Field label="Gancho (0–3s)" id="cp-hook"><input id="cp-hook" className="input" disabled={ro} value={copy.script?.hook ?? ""} onChange={(e) => setCopy({ ...copy, script: { scenes: [], ...copy.script, hook: e.target.value } })} /></Field>
                  <span className="label">Cenas</span>
                  {(copy.script?.scenes ?? []).map((s, i) => (
                    <div key={i} className="slide">
                      <span className="slide-n">{s.seconds}s</span>
                      <div className="grow small"><p><strong>Fala:</strong> {s.narration}</p><p className="muted"><strong>Imagem:</strong> {s.visual}{s.onScreenText ? ` · Texto na tela: ${s.onScreenText}` : ""}</p></div>
                    </div>
                  ))}
                  {copy.script?.audio && <p className="small"><strong>Áudio:</strong> {copy.script.audio}</p>}
                  {copy.script?.recordingTips?.length ? <ul className="list small">{copy.script.recordingTips.map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
                </div>
              )}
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
                <Field label="Legenda complementar" id="cp-caption" hint="Não repete o texto da arte ou dos slides: aprofunda e conduz ao CTA">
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
          {c.status === "VALIDATION" && !ro && (
            <Card title="Aprovação">
              {!rejecting ? (
                <div className="row wrap"><Button variant="primary" onClick={approve}>Aprovar</Button><Button variant="danger" onClick={() => setRejecting(true)}>Rejeitar</Button></div>
              ) : (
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
                  <p><strong>{c.review.score}/10</strong> {c.review.approved ? <Badge tone="good">sem bloqueios</Badge> : <Badge tone="bad">com bloqueios</Badge>}</p>
                  <ul className="list">{c.review.issues.map((i, n) => <li key={n} className={i.severity === "blocking" ? "text-bad" : ""}><strong>{i.field}:</strong> {i.problem} → {i.fix}</li>)}</ul>
                </div>
              ) : <p className="small muted">Peça uma revisão de marca, tom e palavras proibidas antes de validar.</p>}
            </Card>
          )}
          <Card title="Aprovações">
            {(c.approvals ?? []).length === 0 ? <p className="small muted">Nenhuma ainda.</p> : (
              <ul className="plain-list small">{c.approvals!.map((a, i) => <li key={i}>{a.decision === "APPROVED" ? <Badge tone="good">Aprovado</Badge> : <Badge tone="bad">Rejeitado</Badge>} {name(a.by)} · {fmtDateTime(a.at)}{a.reason && <p className="muted">{REJECT_REASONS[a.reason]?.label}{a.note ? ` — ${a.note}` : ""}</p>}</li>)}</ul>
            )}
          </Card>
          <Card title="Histórico"><ul className="plain-list tiny">{[...(c.versions ?? [])].reverse().map((v) => <li key={v.n}>v{v.n} · {v.source === "AI" ? "Claude" : name(v.by)} · {v.note} · {fmtDateTime(v.at)}</li>)}</ul></Card>
          {ro && <Notice>Acesso só de leitura.</Notice>}
        </div>
      </div>
    </Modal>
  );
}
