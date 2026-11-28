import { FORMAT_LABELS, MONTH_LABELS } from "@mibia/core/planning-base";
import { useApp } from "../app";
import { audit, clean, now } from "../lib/data";
import type { Content, Plan } from "../lib/model";
import { dbErrorMessage } from "../lib/platform";
import { ClientAvatar } from "../ui/avatar";
import { Badge, Button, Card, cx, Empty, Field, fmtDate, fmtDateTime, Loading, Notice, toast } from "../ui/kit";
import { useClientAssets } from "./calendar";
import { DesignThumb } from "./design";
import { FORMAT_CLASS } from "./plans";

const { useState } = React;

const STAGE: Record<string, string> = { IDEA: "Pauta", COPY: "Texto em produção", DESIGN: "Arte em produção", VALIDATION: "Aguardando sua aprovação", APPROVED: "Aprovado", TO_SCHEDULE: "Agendando", DONE: "Publicado" };

/** Tela para quem ainda não foi liberado, está inativo/bloqueado ou é cliente sem empresa vinculada. */
export function BlockedScreen({ reason }: { reason: "PENDING" | "INACTIVE" | "BLOCKED" | "NO_CLIENT" }) {
  const text = {
    PENDING: ["Acesso aguardando liberação", "Seu acesso ao Social Mibia foi registrado. O administrador da Mibia Digital precisa liberar e definir o que você pode ver. Volte a abrir a página depois da liberação."],
    INACTIVE: ["Acesso inativo", "Seu acesso está desativado. Fale com a Mibia Digital se precisar voltar a usar a plataforma."],
    BLOCKED: ["Acesso bloqueado", "Seu acesso foi bloqueado pelo administrador da plataforma."],
    NO_CLIENT: ["Nenhuma empresa vinculada", "Seu usuário é de cliente, mas ainda não tem empresa vinculada. A Mibia Digital precisa vincular a sua empresa ao seu acesso."],
  }[reason];
  return (
    <div className="blocked">
      <span className="blocked-icon" aria-hidden="true">🔒</span>
      <h1>{text[0]}</h1>
      <p className="muted">{text[1]}</p>
    </div>
  );
}

/** Início do portal do cliente: o que precisa da aprovação dele e os próximos posts. */
export function PortalHome() {
  const { contents, plans, clients, go, realP } = useApp();
  if (contents.loading || plans.loading) return <Loading stale={contents.stale} />;
  const pendingPosts = contents.data.filter((c) => c.status === "VALIDATION");
  const pendingPlans = plans.data.filter((p) => p.status === "IN_REVIEW");
  const today = new Date().toISOString().slice(0, 10);
  const next = contents.data.filter((c) => c.date && c.date >= today && c.status !== "ARCHIVED" && c.status !== "IDEA").sort((a, b) => a.date!.localeCompare(b.date!)).slice(0, 8);
  const names = clients.data.map((c) => c.name).join(", ");
  return (
    <div className="stack">
      <div className="page-head"><div><h1>Olá! 👋</h1><p className="muted">Acompanhe os conteúdos de {names || "sua empresa"} e aprove o que a Mibia Digital preparou.</p></div></div>
      <div className="portal-kpis">
        <button className={cx("portal-kpi", pendingPosts.length + pendingPlans.length > 0 && "portal-kpi-hot")} onClick={() => go("aprovacoes")}>
          <span className="portal-kpi-n">{pendingPosts.length + pendingPlans.length}</span>
          <span>aguardando sua aprovação</span>
          <span className="tiny">{pendingPlans.length ? `${pendingPlans.length} planejamento(s) · ` : ""}{pendingPosts.length} post(s)</span>
        </button>
        <button className="portal-kpi" onClick={() => go("calendario")}><span className="portal-kpi-n">{next.length}</span><span>próximos posts</span><span className="tiny">ver no calendário</span></button>
        <button className="portal-kpi" onClick={() => go("planejamento")}><span className="portal-kpi-n">{plans.data.length}</span><span>planejamentos</span><span className="tiny">ver todos</span></button>
      </div>
      {!realP.canWrite && <Notice tone="info">Seu acesso é só de consulta. Para aprovar e comentar, peça à Mibia Digital acesso de Colaborador.</Notice>}
      <Card title="Próximos posts">
        {next.length === 0 ? <p className="small muted">Nenhum post agendado por enquanto.</p> : (
          <ul className="plain-list portal-next">
            {next.map((c) => (
              <li key={c.id} className="feed-row">
                <span className="mono small muted">{fmtDate(c.date)}</span>
                <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
                <span className="grow-min ellipsis small">{c.title}</span>
                <Badge tone={c.status === "VALIDATION" ? "warn" : c.status === "APPROVED" || c.status === "DONE" ? "good" : undefined}>{STAGE[c.status] ?? c.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Aprovações do cliente: planejamentos em revisão e posts em validação. Cada decisão fica ligada à versão do conteúdo. */
export function ApprovalsPage() {
  const { contents, plans, clients, go, realP, name } = useApp();
  const canAct = realP.canWrite && Boolean(realP.db);
  const posts = contents.data.filter((c) => c.status === "VALIDATION").sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const pendingPlans = plans.data.filter((p) => p.status === "IN_REVIEW");
  const { files, tick } = useClientAssets(posts.filter((c) => c.designs?.length).map((c) => c.clientId));
  const decided = contents.data.flatMap((c) => (c.approvals ?? []).filter((a) => a.byClient).map((a) => ({ c, a }))).sort((x, y) => y.a.at.localeCompare(x.a.at)).slice(0, 10);
  if (contents.loading || plans.loading) return <Loading stale={contents.stale} />;
  return (
    <div className="stack">
      <div className="page-head"><div><h1>Aprovações</h1><p className="muted">Aprove ou peça ajustes. Cada decisão fica registrada com a versão do conteúdo que você viu.</p></div></div>
      {!canAct && <Notice tone="info">Seu acesso é só de consulta: você vê os conteúdos, mas não pode aprovar. Peça à Mibia Digital acesso de Colaborador.</Notice>}
      {pendingPlans.length > 0 && (
        <section className="stack-sm">
          <h2 className="section-title">Planejamentos</h2>
          {pendingPlans.map((pl) => <PlanApproval key={pl.id} plan={pl} canAct={canAct} clientName={clients.data.find((c) => c.id === pl.clientId)?.name ?? ""} ideas={contents.data.filter((c) => c.planId === pl.id && c.status === "IDEA")} onOpen={() => go("plano-" + pl.id)} />)}
        </section>
      )}
      <section className="stack-sm">
        <h2 className="section-title">Posts</h2>
        {posts.length === 0 ? <Empty title="Nada para aprovar agora">Quando a Mibia Digital enviar um post para validação, ele aparece aqui.</Empty> : (
          <div className="approve-grid">
            {posts.map((c) => <PostApproval key={c.id} content={c} canAct={canAct} files={files[c.clientId] ?? []} redraw={tick} client={clients.data.find((x) => x.id === c.clientId)} />)}
          </div>
        )}
      </section>
      {decided.length > 0 && (
        <Card title="Suas últimas decisões">
          <ul className="plain-list small">
            {decided.map(({ c, a }, i) => (
              <li key={i} className="row wrap">
                <Badge tone={a.decision === "APPROVED" ? "good" : "warn"}>{a.decision === "APPROVED" ? "Aprovado" : "Ajuste pedido"}</Badge>
                <strong>{c.title}</strong>
                <span className="muted">versão {a.version ?? "—"} · {fmtDateTime(a.at)} · {name(a.by)}</span>
                {a.note && <span className="muted">— “{a.note}”</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function PlanApproval({ plan, ideas, clientName, canAct, onOpen }: { plan: Plan; ideas: Content[]; clientName: string; canAct: boolean; onOpen: () => void }) {
  const { realP: p } = useApp();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const label = `${MONTH_LABELS[plan.month - 1]} ${plan.year}`;
  async function approve() {
    setBusy(true);
    try {
      for (const c of ideas) await p.db!.doc(`contents/${c.id}`).update({ status: "COPY", updatedAt: now() });
      await p.db!.doc(`plans/${plan.id}`).update(clean({ status: "APPROVED", approvedAt: now(), approvedBy: p.userId, clientFeedback: [...(plan.clientFeedback ?? []), { at: now(), by: p.userId, decision: "APPROVED" }] }));
      await audit(p.db, p.userId, "plan.client.approve", "Plan", `Cliente aprovou o planejamento ${label} (${ideas.length} pautas)`, { entityId: plan.id, clientId: plan.clientId, origem: "cliente" });
      toast.ok("Planejamento aprovado. A Mibia Digital já pode produzir os posts.");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function requestChanges() {
    if (note.trim().length < 5) return toast.err("Conte o que precisa mudar.");
    setBusy(true);
    try {
      await p.db!.doc(`plans/${plan.id}`).update(clean({ clientFeedback: [...(plan.clientFeedback ?? []), { at: now(), by: p.userId, decision: "CHANGES", note: note.trim() }] }));
      await audit(p.db, p.userId, "plan.client.changes", "Plan", `Cliente pediu ajustes no planejamento ${label}: ${note.trim()}`, { entityId: plan.id, clientId: plan.clientId, origem: "cliente" });
      toast.ok("Pedido de ajuste enviado para a Mibia Digital.");
      setAsking(false); setNote("");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  const last = plan.clientFeedback?.[plan.clientFeedback.length - 1];
  return (
    <div className="card card-pad approve-plan">
      <div className="row between wrap">
        <div><strong className="cap">{label}</strong> <span className="muted small">· {clientName} · {ideas.length} pautas</span></div>
        <Button small variant="ghost" onClick={onOpen}>Ver planejamento completo</Button>
      </div>
      {plan.strategy?.positioningFocus && <p className="small">Foco do mês: <strong>{plan.strategy.positioningFocus}</strong></p>}
      {last?.decision === "CHANGES" && <Notice tone="warn">Você pediu ajustes em {fmtDateTime(last.at)}: “{last.note}”. A Mibia Digital está revisando.</Notice>}
      {canAct && (asking ? (
        <div className="stack-sm">
          <Field label="O que precisa mudar?" id={"pc-" + plan.id}><textarea id={"pc-" + plan.id} className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: trocar a pauta do dia 10 por uma sobre a promoção de Natal" /></Field>
          <div className="row"><Button variant="primary" busy={busy} onClick={requestChanges}>Enviar pedido de ajuste</Button><Button variant="ghost" onClick={() => setAsking(false)}>Cancelar</Button></div>
        </div>
      ) : (
        <div className="row wrap"><Button variant="primary" busy={busy} onClick={approve}>Aprovar planejamento</Button><Button onClick={() => setAsking(true)}>Pedir ajustes</Button></div>
      ))}
    </div>
  );
}

function PostApproval({ content: c, canAct, files, redraw, client }: { content: Content; canAct: boolean; files: Parameters<typeof DesignThumb>[0]["files"]; redraw: number; client?: import("../lib/model").Client }) {
  const { realP: p, name } = useApp();
  const [mode, setMode] = useState<null | "changes" | "comment">(null);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState<"COPY" | "DESIGN">("DESIGN");
  const [busy, setBusy] = useState(false);
  const [slide, setSlide] = useState(0);
  const version = c.versions?.length ?? 1;
  const ref = () => p.db!.doc(`contents/${c.id}`);
  async function approve() {
    setBusy(true);
    try {
      await ref().update(clean({ status: "APPROVED", approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "APPROVED", byClient: true, version }], updatedAt: now() }));
      await audit(p.db, p.userId, "content.client.approve", "Content", `Cliente aprovou "${c.title}" (versão ${version})`, { entityId: c.id, clientId: c.clientId, origem: "cliente" });
      toast.ok("Post aprovado.");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function requestChanges() {
    if (note.trim().length < 5) return toast.err("Conte o que precisa mudar.");
    setBusy(true);
    try {
      await ref().update(clean({ status: target, approvals: [...(c.approvals ?? []), { at: now(), by: p.userId, decision: "REJECTED", note: note.trim(), byClient: true, version, target }], updatedAt: now() }));
      await audit(p.db, p.userId, "content.client.changes", "Content", `Cliente pediu ajuste ${target === "COPY" ? "no texto" : "na arte"} de "${c.title}" (versão ${version}): ${note.trim()}`, { entityId: c.id, clientId: c.clientId, origem: "cliente" });
      toast.ok("Pedido de ajuste enviado.");
      setMode(null); setNote("");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function comment() {
    if (!note.trim()) return;
    setBusy(true);
    try {
      await ref().update(clean({ comments: [...(c.comments ?? []), { id: Date.now().toString(36), at: now(), by: p.userId, text: `[cliente · versão ${version}] ${note.trim()}` }] }));
      await audit(p.db, p.userId, "content.client.comment", "Content", `Cliente comentou em "${c.title}"`, { entityId: c.id, clientId: c.clientId, origem: "cliente" });
      toast.ok("Comentário enviado."); setMode(null); setNote("");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  const designs = c.designs ?? [];
  const caption = [c.copy?.caption ?? c.body?.caption, c.copy?.cta && !(c.copy?.caption ?? "").includes(c.copy.cta) ? c.copy.cta : "", (c.copy?.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n");
  return (
    <article className="card approve-card">
      <div className="approve-media">
        {designs.length ? <DesignThumb design={designs[Math.min(slide, designs.length - 1)]} files={files} redraw={redraw} className="approve-canvas" /> : <span className={"approve-ph " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}<br /><small>sem arte</small></span>}
        {designs.length > 1 && (
          <div className="approve-dots" role="group" aria-label="Peças">
            {designs.map((_, i) => <button key={i} className={cx(i === slide && "on")} aria-label={`Peça ${i + 1}`} onClick={() => setSlide(i)} />)}
          </div>
        )}
      </div>
      <div className="approve-body">
        <div className="row wrap">
          <ClientAvatar client={client} size={20} />
          <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
          <span className="small muted">{fmtDate(c.date)} · versão {version}</span>
        </div>
        <strong>{c.title}</strong>
        {caption ? <p className="small pre approve-caption">{caption}</p> : <p className="small muted">Sem legenda.</p>}
        {(c.comments?.length ?? 0) > 0 && (
          <details className="small"><summary>{c.comments!.length} comentário(s)</summary>
            <ul className="plain-list">{c.comments!.map((m) => <li key={m.id}><strong>{name(m.by)}:</strong> {m.text}</li>)}</ul>
          </details>
        )}
        {canAct && (mode ? (
          <div className="stack-sm">
            {mode === "changes" && (
              <div className="seg" role="group" aria-label="Onde ajustar">
                <button className={cx("seg-btn", target === "DESIGN" && "seg-on")} aria-pressed={target === "DESIGN"} onClick={() => setTarget("DESIGN")}>Ajustar a arte</button>
                <button className={cx("seg-btn", target === "COPY" && "seg-on")} aria-pressed={target === "COPY"} onClick={() => setTarget("COPY")}>Ajustar o texto</button>
              </div>
            )}
            <textarea className="input" rows={3} aria-label={mode === "changes" ? "O que precisa mudar" : "Comentário"} placeholder={mode === "changes" ? "O que precisa mudar?" : "Escreva seu comentário"} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="row">
              <Button small variant="primary" busy={busy} onClick={mode === "changes" ? requestChanges : comment}>{mode === "changes" ? "Enviar pedido de ajuste" : "Enviar comentário"}</Button>
              <Button small variant="ghost" onClick={() => { setMode(null); setNote(""); }}>Cancelar</Button>
            </div>
          </div>
        ) : (
          <div className="row wrap">
            <Button small variant="primary" busy={busy} onClick={approve}>Aprovar</Button>
            <Button small onClick={() => setMode("changes")}>Pedir ajustes</Button>
            <Button small variant="ghost" onClick={() => setMode("comment")}>Comentar</Button>
          </div>
        ))}
      </div>
    </article>
  );
}
