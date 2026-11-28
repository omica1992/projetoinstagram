import {
  CONTENT_TYPE_LABELS, CONTENT_TYPES, daysInMonth, DEFAULT_PLAN_CONFIG, FORMAT_LABELS, FORMATS, FUNNEL_LABELS, FUNNEL_STAGES, MONTH_LABELS,
  OBJECTIVE_LABELS, OBJECTIVES, checkDays, checkPlanConfig, definedCounts, WEEKDAY_LABELS, type PlanConfig,
} from "@mibia/core/planning-base";
import { useApp } from "../app";
import { createEventItem, designFiles, FIELD_LABELS, freeDateNear, generatePlanWithClaude, normalizeItems, planChat, regenerateFields, type ChatOperation, type EditableField, type PlanItem, type PlanProgress } from "../lib/ai";
import { audit, clean, newId, now } from "../lib/data";
import { useKnowledge } from "../lib/knowledge";
import { DesignThumb } from "./design";
import { ClientAvatar } from "../ui/avatar";
import { loadBrandFonts } from "../lib/design";
import { runJob } from "../lib/jobs";
import { useJobs } from "../ui/jobs";
import type { ClientFile, Content, Plan, PlanEvent } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { Badge, Button, Card, ConfirmButton, cx, Empty, Field, fmtDate, fmtDateTime, Loading, Modal, type ModalNav, Notice, toast } from "../ui/kit";

const { useState, useRef, useEffect } = React;

export const PLAN_STATUS: Record<Plan["status"], { label: string; tone: "neutral" | "info" | "warn" | "good" }> = {
  DRAFT: { label: "Rascunho", tone: "neutral" }, GENERATING: { label: "Gerando", tone: "info" }, IN_REVIEW: { label: "Em revisão", tone: "warn" }, APPROVED: { label: "Aprovado", tone: "good" },
};
export const FORMAT_CLASS: Record<string, string> = { FEED: "fmt-feed", CAROUSEL: "fmt-carousel", REELS: "fmt-reels", STORIES: "fmt-stories", PHOTO: "fmt-photo" };

export function toItem(c: Content): PlanItem & { id: string } {
  const b = c.body ?? {};
  return {
    id: c.id, title: c.title, theme: c.theme ?? "", date: c.date ?? "", format: c.format, objective: c.objective ?? "ALCANCE",
    funnelStage: c.funnelStage ?? "TOP", contentType: c.contentType ?? "EDUCATIVO", audience: b.audience ?? "", hook: b.hook ?? "",
    approach: b.approach ?? "", centralMessage: b.centralMessage ?? "", cta: b.cta ?? "", rationale: b.rationale ?? "", outline: b.outline ?? [], caption: b.caption ?? "",
  };
}

/** Monta o documento de conteúdo a partir de uma pauta, guardando versão (nada é sobrescrito sem histórico). */
export function itemToContent(item: PlanItem, base: Partial<Content>, by: string | null, source: "AI" | "HUMAN", note: string): Partial<Content> {
  const body = { audience: item.audience, hook: item.hook, approach: item.approach, centralMessage: item.centralMessage, cta: item.cta, rationale: item.rationale, outline: item.outline, caption: item.caption };
  const prev = base.versions ?? [];
  const n = (prev[prev.length - 1]?.n ?? 0) + 1;
  return {
    ...base, title: item.title, theme: item.theme, date: item.date, format: item.format, objective: item.objective, funnelStage: item.funnelStage,
    contentType: item.contentType, body, updatedAt: now(),
    versions: [...prev, { n, at: now(), by, source, note, snapshot: { title: item.title, body } }].slice(-20),
  };
}

// ───────────────────────── Lista ─────────────────────────

export function PlansPage() {
  const { plans, clients, contents, go, p } = useApp();
  const [creating, setCreating] = useState(false);
  const [delPlan, setDelPlan] = useState<Plan | null>(null);
  const [fClient, setFClient] = useState("");
  const [fPeriod, setFPeriod] = useState("");
  const [fStatus, setFStatus] = useState("");
  const periods = Array.from(new Set(plans.data.map((pl) => `${pl.year}-${String(pl.month).padStart(2, "0")}`))).sort().reverse();
  const sorted = [...plans.data]
    .filter((pl) => (!fClient || pl.clientId === fClient) && (!fPeriod || `${pl.year}-${String(pl.month).padStart(2, "0")}` === fPeriod) && (!fStatus || pl.status === fStatus))
    .sort((a, b) => b.year - a.year || b.month - a.month);
  const filtering = Boolean(fClient || fPeriod || fStatus);
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Planejamento de conteúdo</h1><p className="muted">Calendários mensais por cliente, gerados com o Claude e aprovados pela equipe.</p></div>
        {p.canWrite && <Button variant="primary" onClick={() => setCreating(true)} disabled={!clients.data.length}>Novo planejamento</Button>}
      </div>
      {plans.data.length > 0 && (
        <div className="row wrap">
          <select className="input input-narrow" aria-label="Filtrar cliente" value={fClient} onChange={(e) => setFClient(e.target.value)}><option value="">Todos os clientes</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select className="input input-narrow" aria-label="Filtrar período" value={fPeriod} onChange={(e) => setFPeriod(e.target.value)}><option value="">Todos os meses</option>{periods.map((x) => <option key={x} value={x}>{MONTH_LABELS[Number(x.slice(5)) - 1]} {x.slice(0, 4)}</option>)}</select>
          <select className="input input-narrow" aria-label="Filtrar status" value={fStatus} onChange={(e) => setFStatus(e.target.value)}><option value="">Todos os status</option>{Object.entries(PLAN_STATUS).map(([v, st]) => <option key={v} value={v}>{st.label}</option>)}</select>
          {filtering && <Button small variant="ghost" onClick={() => { setFClient(""); setFPeriod(""); setFStatus(""); }}>Limpar filtros</Button>}
          <span className="small muted">{sorted.length} de {plans.data.length}</span>
        </div>
      )}
      {plans.loading ? <Loading stale={plans.stale} /> : filtering && sorted.length === 0 ? <Empty title="Nenhum planejamento com esses filtros">Ajuste ou limpe os filtros.</Empty> : sorted.length === 0 ? (
        <Empty title="Nenhum planejamento ainda" action={p.canWrite && clients.data.length > 0 && <Button variant="primary" onClick={() => setCreating(true)}>Criar o primeiro</Button>}>
          {clients.data.length ? "Escolha um cliente e o mês; o Claude monta o calendário completo." : "Cadastre um cliente primeiro."}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Mês</th><th>Cliente</th><th>Status</th><th className="num">Pautas</th>{p.canWrite && <th></th>}</tr></thead>
            <tbody>
              {sorted.map((pl) => (
                <tr key={pl.id} className="clickable" onClick={() => go("plano-" + pl.id)}>
                  <td><strong className="cap">{MONTH_LABELS[pl.month - 1]} {pl.year}</strong></td>
                  <td><span className="client-cell"><ClientAvatar client={clients.data.find((c) => c.id === pl.clientId)} size={26} />{clients.data.find((c) => c.id === pl.clientId)?.name ?? "—"}</span></td>
                  <td><Badge tone={PLAN_STATUS[pl.status].tone}>{PLAN_STATUS[pl.status].label}</Badge></td>
                  <td className="num">{contents.data.filter((c) => c.planId === pl.id && c.status !== "ARCHIVED").length}</td>
                  {p.canWrite && <td className="num"><Button small variant="ghost" onClick={(e) => { e.stopPropagation(); setDelPlan(pl); }}>Excluir</Button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {delPlan && <DeletePlanDialog plan={delPlan} onClose={() => setDelPlan(null)} onDeleted={() => setDelPlan(null)} />}
      {creating && <NewPlanModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function ConfigForm({ value, onChange, disabled }: { value: PlanConfig; onChange: (c: PlanConfig) => void; disabled?: boolean }) {
  const set = <K extends keyof PlanConfig>(k: K, v: PlanConfig[K]) => onChange({ ...value, [k]: v });
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const sum = value.funnel.top + value.funnel.middle + value.funnel.bottom;
  const text = (k: "audience" | "themes" | "campaigns" | "toneOfVoice" | "cta" | "restrictions" | "notes", label: string, ph: string) => (
    <Field label={label} id={"cfg-" + k}><textarea id={"cfg-" + k} rows={2} className="input" disabled={disabled} placeholder={ph} value={value[k] ?? ""} onChange={(e) => set(k, e.target.value || undefined)} /></Field>
  );
  return (
    <fieldset className="stack" disabled={disabled}>
      <div className="grid-2">
        <Field label="Publicações no mês" id="cfg-freq"><input id="cfg-freq" type="number" min={1} max={60} className="input input-narrow" value={value.frequency} onChange={(e) => set("frequency", Number(e.target.value) || 1)} /></Field>
        <div className="field"><span className="label">Dias para publicar</span>
          <div className="row wrap">{WEEKDAY_LABELS.map((d, i) => <label key={d} className="check-pill"><input type="checkbox" checked={value.weekdays.includes(i)} onChange={() => set("weekdays", toggle(value.weekdays, i).sort())} />{d}</label>)}</div>
          <label className="check small" style={{ marginTop: 6 }}><input type="checkbox" checked={Boolean(value.flexibleDates)} onChange={(e) => set("flexibleDates", e.target.checked)} /> Claude pode ajustar os dias para datas sazonais, comemorativas ou específicas</label>
          <span className="hint">{value.flexibleDates ? "Os dias marcados são a base; o Claude pode mover uma pauta para o dia de um evento relevante (sempre 1 por dia)." : "As pautas ficam só nos dias marcados."}</span>
        </div>
      </div>
      <div className="field"><span className="label">Formatos e quantidade de cada</span>
        <div className="row wrap">{FORMATS.map((f) => <label key={f} className="check-pill"><input type="checkbox" checked={value.formats.includes(f)} onChange={() => set("formats", toggle(value.formats, f))} />{FORMAT_LABELS[f]}</label>)}</div>
        {value.formats.length > 0 && (
          <div className="row wrap" style={{ marginTop: 8 }}>
            {value.formats.map((f) => (
              <label key={f} className="row small">{FORMAT_LABELS[f]}
                <input type="number" min={0} className="input input-tiny" aria-label={"Quantidade de " + FORMAT_LABELS[f]} placeholder="auto"
                  value={value.formatCounts?.[f] ?? ""}
                  onChange={(e) => { const v = e.target.value; const next = { ...(value.formatCounts ?? {}) }; if (v === "") delete next[f]; else next[f] = Math.max(0, Math.floor(Number(v))); set("formatCounts", next); }} />
              </label>
            ))}
            <span className="small muted">{(() => { const c = definedCounts(value); const n = Object.values(c).reduce((a, b) => a + (b ?? 0), 0); return Object.keys(c).length ? `${n} de ${value.frequency} definidas${n < value.frequency ? "; o Claude distribui o resto" : ""}` : "Em branco: o Claude sugere a proporção"; })()}</span>
          </div>
        )}
        <p className="hint">Sempre no máximo 1 publicação por dia, alternando os formatos ao longo do mês.</p>
      </div>
      <div className="field"><span className="label">Objetivos</span>
        <div className="row wrap">{OBJECTIVES.map((o) => <label key={o} className="check-pill"><input type="checkbox" checked={value.objectives.includes(o)} onChange={() => set("objectives", toggle(value.objectives, o))} />{OBJECTIVE_LABELS[o]}</label>)}</div>
      </div>
      <div className="field"><span className="label">Funil (%)</span>
        <div className="row wrap">
          {(["top", "middle", "bottom"] as const).map((k) => (
            <label key={k} className="row small">{FUNNEL_LABELS[k === "top" ? "TOP" : k === "middle" ? "MIDDLE" : "BOTTOM"]}
              <input type="number" min={0} max={100} className="input input-tiny" aria-label={"Funil " + k} value={value.funnel[k]} onChange={(e) => set("funnel", { ...value.funnel, [k]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <span className={cx("small", sum === 100 ? "text-good" : "text-bad")}>Total: {sum}%</span>
        </div>
      </div>
      <div className="grid-2">
        {text("audience", "Público / persona foco", "Vazio = público do cliente")}
        {text("themes", "Temas obrigatórios", "Um por linha")}
        {text("campaigns", "Campanhas, ofertas e lançamentos", "Ex.: Natal dia 15")}
        {text("cta", "CTA esperado", "Ex.: pedir pelo WhatsApp")}
        {text("toneOfVoice", "Ajuste de tom de voz", "Só se diferente do cadastrado")}
        {text("restrictions", "Restrições deste mês", "Temas e abordagens proibidas")}
      </div>
      {text("notes", "Orientações complementares", "Qualquer informação extra")}
    </fieldset>
  );
}

/** Valida a configuração; com o mês, confere também a regra de 1 publicação por dia. */
function validateConfig(c: PlanConfig, year?: number, month?: number): string | null {
  return checkPlanConfig(c) ?? (year && month ? checkDays(c, year, month) : null);
}

function NewPlanModal({ onClose }: { onClose: () => void }) {
  const { p, clients, plans, go } = useApp();
  const next = new Date(); next.setMonth(next.getMonth() + 1);
  const [clientId, setClientId] = useState(clients.data.find((c) => c.status === "ACTIVE")?.id ?? "");
  const [period, setPeriod] = useState(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
  const client = clients.data.find((c) => c.id === clientId);
  const [config, setConfig] = useState<PlanConfig>({ ...DEFAULT_PLAN_CONFIG, frequency: client?.contractedPostsPerMonth || DEFAULT_PLAN_CONFIG.frequency });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function create() {
    const [year, month] = period.split("-").map(Number);
    if (!clientId) return setError("Escolha o cliente.");
    if (!year || !month) return setError("Escolha o mês.");
    const err = validateConfig(config, year, month); if (err) return setError(err);
    const dup = plans.data.find((x) => x.clientId === clientId && x.year === year && x.month === month);
    if (dup) return setError("Já existe planejamento deste cliente para este mês.");
    setBusy(true);
    try {
      const id = newId();
      await p.db!.doc(`plans/${id}`).set(clean({ clientId, year, month, status: "DRAFT", config, events: [], strategy: null, createdAt: now() }));
      await audit(p.db, p.userId, "plan.create", "Plan", `Planejamento ${month}/${year} de "${client?.name}" criado`, { entityId: id, clientId });
      onClose();
      go("plano-" + id);
    } catch (e) { setError(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Novo planejamento" onClose={onClose} wide>
      <div className="stack">
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="grid-2">
          <Field label="Cliente" id="np-client"><select id="np-client" className="input" value={clientId} onChange={(e) => { setClientId(e.target.value); const c = clients.data.find((x) => x.id === e.target.value); if (c?.contractedPostsPerMonth) setConfig({ ...config, frequency: c.contractedPostsPerMonth }); }}>
            {clients.data.filter((c) => c.status === "ACTIVE").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></Field>
          <Field label="Mês" id="np-period"><input id="np-period" type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        </div>
        <ConfigForm value={config} onChange={setConfig} />
        <div className="row"><Button variant="primary" busy={busy} onClick={create}>Criar planejamento</Button><Button variant="ghost" onClick={onClose}>Cancelar</Button></div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Detalhe ─────────────────────────

type PlanView = "mes" | "lista" | "feed" | "datas" | "chat";
const PLAN_VIEWS: PlanView[] = ["mes", "lista", "feed", "datas", "chat"];

/** Faixa de resumo: números do mês e a configuração, numa linha só. */
function PlanSummary({ plan, items, editable, editingConfig, setEditingConfig }: { plan: Plan; items: Content[]; editable: boolean; editingConfig: boolean; setEditingConfig: (v: boolean) => void }) {
  const byFormat = plan.config.formats.map((f) => [f, items.filter((c) => c.format === f).length] as const);
  const funnel = (["TOP", "MIDDLE", "BOTTOM"] as const).map((f) => items.filter((c) => c.funnelStage === f).length);
  const inProd = items.filter((c) => c.status !== "IDEA").length;
  const score = plan.strategy?.review?.score;
  return (
    <section className="card plan-summary">
      <div className="plan-stats">
        <div className="plan-stat"><span className="plan-stat-n">{items.length}<small>/{plan.config.frequency}</small></span><span className="tiny muted">pautas</span></div>
        <div className="plan-stat"><span className="row wrap gap-xs">{byFormat.map(([f, n]) => <span key={f} className={"fmt " + FORMAT_CLASS[f]}>{FORMAT_LABELS[f]} {n}</span>)}</span><span className="tiny muted">formatos</span></div>
        <div className="plan-stat"><span className="funnel-bar" aria-label={`Funil: topo ${funnel[0]}, meio ${funnel[1]}, fundo ${funnel[2]}`}>
          {funnel.map((n, i) => n ? <span key={i} className={`fb fb-${i}`} style={{ flex: n }}>{n}</span> : null)}
        </span><span className="tiny muted">topo · meio · fundo</span></div>
        <div className="plan-stat"><span className="plan-stat-n">{inProd}</span><span className="tiny muted">na produção</span></div>
        {score != null && <div className="plan-stat"><span className={cx("plan-stat-n", score >= 8 ? "text-good" : score < 6 ? "text-bad" : "")}>{score}<small>/10</small></span><span className="tiny muted">revisão do Claude</span></div>}
      </div>
      <div className="plan-config">
        {editingConfig ? <ConfigEditor plan={plan} onDone={() => setEditingConfig(false)} /> : (
          <>
            <p className="small muted grow-min"><strong className="label-inline">Configuração</strong> {plan.config.frequency} publicações · funil {plan.config.funnel.top}/{plan.config.funnel.middle}/{plan.config.funnel.bottom} · {plan.config.weekdays.map((d) => WEEKDAY_LABELS[d]).join(", ")}{plan.config.flexibleDates ? " (datas flexíveis)" : ""}</p>
            {editable && <Button small variant="ghost" onClick={() => setEditingConfig(true)}>Editar configuração</Button>}
          </>
        )}
      </div>
    </section>
  );
}

/** Estratégia em leitura corrida: foco, objetivos e pilares em blocos que se ajustam ao conteúdo; revisão em destaque. */
function StrategyPanel({ strategy: s, items, onPick }: { strategy: NonNullable<Plan["strategy"]>; items: Content[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("mibia.strategyOpen") !== "0"; } catch { return true; } });
  const toggle = () => { const n = !open; setOpen(n); try { localStorage.setItem("mibia.strategyOpen", n ? "1" : "0"); } catch { /* sem armazenamento */ } };
  const r = s.review;
  return (
    <section className="card strategy">
      <button className="strategy-head" aria-expanded={open} onClick={toggle}>
        <span className="grow-min">
          <span className="eyebrow">Estratégia do mês</span>
          {s.positioningFocus && <strong className="strategy-focus">{s.positioningFocus}</strong>}
        </span>
        <span className="small muted nowrap">{open ? "Recolher ▲" : "Ver estratégia ▼"}</span>
      </button>
      {open && (
        <div className="strategy-body">
          {s.objectives?.length ? (
            <div>
              <p className="label">Objetivos</p>
              <ol className="goal-list">{s.objectives.map((o, i) => <li key={i}><span className="goal-n">{i + 1}</span><span><strong>{o.goal}</strong><span className="tiny muted"> · medir por {o.metric}</span></span></li>)}</ol>
            </div>
          ) : null}
          {s.pillars?.length ? (
            <div>
              <p className="label">Pilares de conteúdo</p>
              <ul className="pillar-grid">{s.pillars.map((x, i) => <li key={i} className="pillar"><strong className="small">{x.name}</strong><span className="tiny muted">{x.description}</span></li>)}</ul>
            </div>
          ) : null}
          {s.keyMessages?.length ? <div><p className="label">Mensagens-chave</p><ul className="chips">{s.keyMessages.map((m, i) => <li key={i} className="chip">{m}</li>)}</ul></div> : null}
          {r && (
            <div className="review-box">
              <span className={cx("review-score", r.score >= 8 ? "good" : r.score < 6 ? "bad" : "")}>{r.score}<small>/10</small></span>
              <div className="grow-min">
                <p className="small"><strong>Revisão do Claude.</strong> {r.summary}</p>
                {r.issues?.length ? <ul className="review-issues">{r.issues.map((i, n) => {
                  const target = i.item >= 0 ? items[i.item] : undefined;
                  return (
                    <li key={n} className={cx("small", i.severity === "blocking" && "text-bad")}>
                      {target ? <button className="link small" onClick={() => onPick(target.id)}>{target.title}</button> : i.item >= 0 ? `Pauta ${i.item + 1}` : "Geral"}: {i.problem}{i.fix ? <span className="muted"> — {i.fix}</span> : null}
                    </li>
                  );
                })}</ul> : null}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Ao lado da prévia do feed: a ordem dos posts como aparecem no perfil + stories. */
function FeedOrder({ items, onPick }: { items: Content[]; onPick: (id: string) => void }) {
  const feed = items.filter((c) => IN_FEED.has(c.format) && c.date).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const stories = items.filter((c) => c.format === "STORIES").sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const row = (c: Content) => (
    <li key={c.id}><button className="feed-row" onClick={() => onPick(c.id)}>
      <span className="mono small muted">{c.date?.slice(8)}/{c.date?.slice(5, 7)}</span>
      <span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span>
      <span className="grow-min ellipsis small">{c.title}</span>
      <span className="tiny muted">{STATUS_SHORT[c.status] ?? c.status}</span>
    </button></li>
  );
  return (
    <div className="stack-sm feed-order">
      <p className="label">Ordem no perfil (mais recente primeiro)</p>
      <ul className="plain-list">{feed.map(row)}</ul>
      {stories.length > 0 && <><p className="label">Stories (fora do grid)</p><ul className="plain-list">{stories.map(row)}</ul></>}
    </div>
  );
}

export function PlanDetail({ id }: { id: string }) {
  const { p, plans, clients, contents, skills, go } = useApp();
  const plan = plans.data.find((x) => x.id === id);
  const client = clients.data.find((c) => c.id === plan?.clientId);
  const k = useKnowledge(plan?.clientId ?? null);
  const [view, setView] = useState<PlanView>(() => { try { const v = localStorage.getItem("mibia.planView") as PlanView; return PLAN_VIEWS.includes(v) ? v : "mes"; } catch { return "mes"; } });
  const chooseView = (v: PlanView) => { setView(v); try { localStorage.setItem("mibia.planView", v); } catch { /* sem armazenamento local */ } };
  const [selected, setSelected] = useState<string | null>(null);
  const [progress, setProgress] = useState<PlanProgress | null>(null);
  const [editingConfig, setEditingConfig] = useState(false);
  const jobsNow = useJobs();
  const [deleting, setDeleting] = useState(false);
  // Fontes da marca carregadas para as capas (calendário e prévia do feed) saírem fiéis
  const [fontsTick, setFontsTick] = useState(0);
  const kClient = k.knowledge?.client;
  useEffect(() => {
    if (!kClient) return;
    void loadBrandFonts(kClient.brand ?? {}, k.files.filter((f) => f.kind === "FONT")).then(() => setFontsTick((n) => n + 1));
  }, [kClient?.id, k.files.length]);
  const abort = useRef<AbortController | null>(null);

  if (plans.loading) return <Loading stale={plans.stale} />;
  if (!plan || !client) return <Empty title="Planejamento não encontrado" action={<Button onClick={() => go("planejamento")}>Voltar</Button>} />;
  const items = contents.data.filter((c) => c.planId === plan.id && c.status !== "ARCHIVED").sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const ideas = items.filter((c) => c.status === "IDEA");
  const editable = p.canWrite && plan.status !== "APPROVED";
  const st = PLAN_STATUS[plan.status];
  const generating = Boolean(progress);
  const chatOn = editable && plan.status === "IN_REVIEW" && Boolean(p.sample) && Boolean(k.knowledge);
  if (view === "chat" && !chatOn) setTimeout(() => setView("mes"));

  /** Data comemorativa → nova pauta criada pelo Claude (no dia da data; se ocupado, no dia livre mais próximo). */
  function addEvent(e: PlanEvent) {
    const kn = k.knowledge!, pl = plan!;
    const taken = items.map((c) => c.date ?? "").filter(Boolean);
    const date = freeDateNear(e.date, taken, { ...pl.config, flexibleDates: true }, pl.year, pl.month);
    if (!date) return toast.err("Não há dia livre no mês para mais uma publicação (máximo 1 por dia).");
    void runJob({ label: `Pauta: ${e.title}`, kind: "plan-event", target: `${pl.id}:${e.date}:${e.title}`, href: `plano-${pl.id}` }, async (step) => {
      step("Claude criando a pauta da data…");
      try {
        const item = await createEventItem(p.sample!, skills.data, kn, pl.config, pl.year, pl.month, e, date);
        const status = pl.status === "APPROVED" ? "COPY" : "IDEA";
        await p.db!.doc(`contents/${newId()}`).set(clean(itemToContent(item, { clientId: pl.clientId, planId: pl.id, status, position: 999, priority: "MEDIUM", createdAt: now(), comments: [], approvals: [] }, p.userId, "AI", `Data: ${e.title}`)));
        await audit(p.db, p.userId, "plan.event.add", "Plan", `Pauta criada para "${e.title}" em ${date}`, { entityId: pl.id, clientId: pl.clientId });
        return `“${item.title}” em ${date.slice(8)}/${date.slice(5, 7)}${date !== e.date ? " (dia da data já ocupado)" : ""}${status === "COPY" ? " — já está na Produção" : ""}.`;
      } catch (err) { throw new Error(sampleErrorMessage(err)); }
    });
  }

  async function generate() {
    if (!p.sample) return toast.err("O Claude não está disponível nesta visualização.");
    if (!k.knowledge) return;
    const err = validateConfig(plan!.config, plan!.year, plan!.month); if (err) return toast.err(err);
    abort.current = new AbortController();
    setProgress({ step: "Preparando o contexto do cliente…", done: [] });
    try {
      const result = await generatePlanWithClaude({ sample: p.sample, skills: skills.data, knowledge: { ...k.knowledge, history: k.knowledge.history.filter((c) => c.planId !== plan!.id) }, config: plan!.config, year: plan!.year, month: plan!.month, onProgress: setProgress, signal: abort.current.signal });
      // Substitui as pautas ainda não aprovadas deste planejamento
      for (const c of ideas) await p.db!.doc(`contents/${c.id}`).delete();
      for (const [i, it] of result.items.entries()) {
        await p.db!.doc(`contents/${newId()}`).set(clean(itemToContent(it, { clientId: client!.id, planId: plan!.id, status: "IDEA", position: i, priority: "MEDIUM", createdAt: now(), comments: [], approvals: [] }, p.userId, "AI", "Gerado pelo Claude")));
      }
      await p.db!.doc(`plans/${plan!.id}`).update(clean({ status: "IN_REVIEW", strategy: result.strategy, events: result.events, generationError: null }));
      await audit(p.db, p.userId, "plan.generate", "Plan", `Claude gerou ${result.items.length} pautas (nota da revisão ${result.strategy.review?.score ?? "-"})`, { entityId: plan!.id, clientId: client!.id });
      toast.ok(`${result.items.length} pautas criadas.`);
    } catch (e) {
      const msg = (e as { code?: string })?.code ? sampleErrorMessage(e) : dbErrorMessage(e);
      if ((e as { code?: string })?.code !== "cancelled") toast.err(msg);
      await p.db!.doc(`plans/${plan!.id}`).update({ generationError: msg }).catch(() => {});
    } finally { setProgress(null); abort.current = null; }
  }

  async function approve() {
    try {
      for (const c of ideas) await p.db!.doc(`contents/${c.id}`).update({ status: "COPY", updatedAt: now() });
      await p.db!.doc(`plans/${plan!.id}`).update({ status: "APPROVED", approvedAt: now(), approvedBy: p.userId });
      await audit(p.db, p.userId, "plan.approve", "Plan", `Planejamento aprovado: ${ideas.length} pautas enviadas para a produção`, { entityId: plan!.id, clientId: client!.id });
      toast.ok(`${ideas.length} pautas enviadas para a produção.`);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }

  const sel = items.find((c) => c.id === selected);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <a href="#planejamento" className="back" onClick={(e) => { e.preventDefault(); go("planejamento"); }}>← Planejamentos</a>
          <h1 className="cap">{MONTH_LABELS[plan.month - 1]} {plan.year} <Badge tone={st.tone}>{generating ? "Gerando" : st.label}</Badge></h1>
          <a href={"#cliente-" + client.id} className="muted" onClick={(e) => { e.preventDefault(); go("cliente-" + client.id); }}>{client.name}</a>
        </div>
        <div className="row wrap">
          {editable && p.sample && !generating && (
            ideas.length ? <ConfirmButton label="Gerar de novo com Claude" question="Substituir as pautas não aprovadas?" confirmLabel="Gerar" onConfirm={generate} />
              : <Button variant="primary" onClick={generate}>Gerar com Claude</Button>
          )}
          {generating && <Button variant="ghost" onClick={() => abort.current?.abort()}>Parar</Button>}
          {plan.status === "IN_REVIEW" && p.canWrite && ideas.length > 0 && !generating && (
            <ConfirmButton variant="primary" label="Aprovar e enviar para produção" question={`Enviar ${ideas.length} pautas?`} confirmLabel="Aprovar" onConfirm={approve} />
          )}
          {p.canWrite && !generating && <Button variant="ghost" onClick={() => setDeleting(true)}>Excluir planejamento</Button>}
        </div>
      </div>

      {progress && (
        <Card title="Os agentes estão trabalhando" sub="Pode levar alguns minutos. Mantenha esta página aberta.">
          <ul className="steps">
            {progress.done.map((d) => <li key={d} className="step-done">{d}</li>)}
            <li className="step-now"><span className="spinner" aria-hidden="true" />{progress.step}</li>
          </ul>
        </Card>
      )}
      {plan.generationError && !generating && <Notice tone="bad">A última geração falhou: {plan.generationError}</Notice>}
      {(() => { const fb = plan.clientFeedback?.[plan.clientFeedback.length - 1]; return fb?.decision === "CHANGES" && plan.status !== "APPROVED" ? <Notice tone="warn"><strong>O cliente pediu ajustes</strong> em {fmtDateTime(fb.at)}: “{fb.note}”</Notice> : null; })()}
      {plan.status === "APPROVED" && <Notice tone="good">Aprovado em {fmtDateTime(plan.approvedAt)}. As pautas estão na Produção.</Notice>}

      <PlanSummary plan={plan} items={items} editable={editable} editingConfig={editingConfig} setEditingConfig={setEditingConfig} />
      {plan.strategy && <StrategyPanel strategy={plan.strategy} items={items} onPick={setSelected} />}

      <div className="plan-tabs">
        <div className="tabs" role="tablist" aria-label="Visualização do planejamento">
          {([
            ["mes", "Calendário", items.length],
            ["lista", "Lista", undefined],
            ["feed", "Prévia do feed", undefined],
            ["datas", "Datas do mês", plan.events?.length ?? 0],
            ...(chatOn ? [["chat", "Ajustar com Claude", undefined]] : []),
          ] as [PlanView, string, number | undefined][]).map(([v, l, n]) => (
            <button key={v} role="tab" aria-selected={view === v} className={cx("tab", view === v && "tab-on")} onClick={() => chooseView(v)}>
              {l}{n ? <span className="tab-count">{n}</span> : null}
            </button>
          ))}
        </div>
      </div>
      {items.length === 0 && !generating && view !== "datas" && view !== "chat" ? (
        <Empty title="Sem pautas ainda">{editable ? "Clique em “Gerar com Claude”. Ele lê a base do cliente, o histórico e as Skills e monta o calendário." : "Aguardando geração."}</Empty>
      ) : view === "mes" ? (
        <MonthGrid plan={plan} items={items} onPick={setSelected} files={designFiles(k.files)} redraw={fontsTick} />
      ) : view === "lista" ? (
        <PlanList plan={plan} items={items} onPick={setSelected} />
      ) : view === "feed" ? (
        <div className="feed-layout">
          <FeedPreview plan={plan} items={items} files={designFiles(k.files)} redraw={fontsTick} onPick={setSelected} canEdit={p.canWrite} />
          <FeedOrder items={items} onPick={setSelected} />
        </div>
      ) : view === "datas" ? (
        (plan.events?.length ?? 0) === 0 ? <Empty title="Nenhuma data comemorativa">As datas aparecem aqui depois que o Claude gera o planejamento.</Empty> : (
          <div className="stack-sm">
            {p.canWrite && p.sample && <p className="small muted">Clique em “+ Adicionar” e o Claude cria uma pauta para a data (no dia ou no dia livre mais próximo).</p>}
            <ul className="event-grid">{[...plan.events!].sort((a, b) => a.date.localeCompare(b.date)).map((e, i) => {
              const covered = items.find((c) => c.date === e.date);
              const busyEv = jobsNow.some((j) => j.status === "running" && j.target === `${plan.id}:${e.date}:${e.title}`);
              return (
                <li key={i} className={cx("event-card", covered && "event-covered")}>
                  <span className="event-date"><strong>{e.date.slice(8)}</strong><span>{MONTH_LABELS[Number(e.date.slice(5, 7)) - 1]?.slice(0, 3)}</span></span>
                  <div className="grow-min">
                    <strong className="small">{e.title}</strong>
                    {e.relevance && <p className="tiny muted">{e.relevance}</p>}
                    {covered ? <button className="link tiny text-good" onClick={() => setSelected(covered.id)}>✓ {covered.title}</button>
                      : p.canWrite && p.sample && k.knowledge ? <Button small busy={busyEv} disabled={busyEv} onClick={() => addEvent(e)}>+ Adicionar</Button> : <p className="tiny muted">Sem pauta nesse dia</p>}
                  </div>
                </li>
              );
            })}</ul>
          </div>
        )
      ) : chatOn ? (
        <PlanChat plan={plan} items={ideas} knowledge={k.knowledge!} />
      ) : null}
      {deleting && plan && <DeletePlanDialog plan={plan} onClose={() => setDeleting(false)} onDeleted={() => go("planejamento")} />}
      {sel && k.knowledge && <ItemModal key={sel.id} nav={(() => { const i = items.findIndex((c) => c.id === sel.id); return { onPrev: i > 0 ? () => setSelected(items[i - 1].id) : null, onNext: i < items.length - 1 ? () => setSelected(items[i + 1].id) : null, label: `${i + 1} de ${items.length}` }; })()} taken={items.filter((c) => c.id !== sel.id && c.date).map((c) => c.date!)} plan={plan} content={sel} knowledge={k.knowledge} editable={editable && sel.status === "IDEA"} onClose={() => setSelected(null)} />}
    </div>
  );
}

type SortKey = "date" | "format" | "theme" | "title" | "funnel" | "objective" | "type" | "status";
const STATUS_SHORT: Record<string, string> = { IDEA: "Pauta", COPY: "Copy", DESIGN: "Design", VALIDATION: "Validação", APPROVED: "Aprovado", TO_SCHEDULE: "Programar", DONE: "Publicado" };

/** Lista do planejamento em colunas, com ordenação e filtros. */
function PlanList({ plan, items, onPick }: { plan: Plan; items: Content[]; onPick: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "date", dir: 1 });
  const [fmt, setFmt] = useState("");
  const [funnel, setFunnel] = useState("");
  const [q, setQ] = useState("");
  const events = new Map((plan.events ?? []).map((e) => [e.date, e.title]));
  const val = (c: Content, k: SortKey): string => ({
    date: c.date ?? "9", format: FORMAT_LABELS[c.format], theme: c.theme ?? "", title: c.title, funnel: String(["TOP", "MIDDLE", "BOTTOM"].indexOf(c.funnelStage ?? "")),
    objective: c.objective ?? "", type: c.contentType ?? "", status: c.status,
  })[k];
  const rows = items
    .filter((c) => (!fmt || c.format === fmt) && (!funnel || c.funnelStage === funnel) && (!q || `${c.title} ${c.theme ?? ""} ${c.body?.hook ?? ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => val(a, sort.key).localeCompare(val(b, sort.key), "pt-BR") * sort.dir || (a.date ?? "").localeCompare(b.date ?? ""));
  const th = (k: SortKey, label: string) => (
    <th aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button className="th-sort" onClick={() => setSort({ key: k, dir: sort.key === k ? (-sort.dir as 1 | -1) : 1 })}>{label}{sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
    </th>
  );
  const weekday = (d?: string | null) => (d ? WEEKDAY_LABELS[new Date(d + "T00:00:00Z").getUTCDay()] : "");
  return (
    <div className="stack-sm">
      <div className="row wrap">
        <input className="input grow" aria-label="Buscar pauta" placeholder="Buscar por tema, título ou gancho" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input input-narrow" aria-label="Filtrar formato" value={fmt} onChange={(e) => setFmt(e.target.value)}><option value="">Todos os formatos</option>{plan.config.formats.map((f) => <option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}</select>
        <select className="input input-narrow" aria-label="Filtrar funil" value={funnel} onChange={(e) => setFunnel(e.target.value)}><option value="">Todo o funil</option>{Object.entries(FUNNEL_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      <div className="table-wrap">
        <table className="table plan-table">
          <thead><tr>{th("date", "Data")}{th("format", "Formato")}{th("theme", "Tema")}{th("title", "Pauta")}{th("funnel", "Funil")}{th("objective", "Objetivo")}{th("type", "Tipo")}{th("status", "Etapa")}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="clickable" tabIndex={0} onClick={() => onPick(c.id)} onKeyDown={(e) => e.key === "Enter" && onPick(c.id)}>
                <td className="mono small nowrap">{fmtDate(c.date)} <span className="muted">{weekday(c.date)}</span>{c.date && events.has(c.date) && <div className="tiny text-warn">{events.get(c.date)}</div>}</td>
                <td><span className={"fmt " + FORMAT_CLASS[c.format]}>{FORMAT_LABELS[c.format]}</span></td>
                <td className="small">{c.theme || "—"}</td>
                <td><strong>{c.title}</strong>{c.body?.hook && <div className="small muted">{c.body.hook}</div>}</td>
                <td className="small">{c.funnelStage ? FUNNEL_LABELS[c.funnelStage] : "—"}</td>
                <td className="small">{OBJECTIVE_LABELS[c.objective as keyof typeof OBJECTIVE_LABELS] ?? c.objective ?? "—"}</td>
                <td className="small">{CONTENT_TYPE_LABELS[c.contentType as keyof typeof CONTENT_TYPE_LABELS] ?? c.contentType ?? "—"}</td>
                <td className="small">{STATUS_SHORT[c.status] ?? c.status}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="small muted">Nenhuma pauta com esses filtros.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MonthGrid({ plan, items, onPick, files, redraw }: { plan: Plan; items: Content[]; onPick: (id: string) => void; files: ClientFile[]; redraw: number }) {
  const first = new Date(plan.year, plan.month - 1, 1).getDay();
  const total = daysInMonth(plan.year, plan.month);
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const iso = (d: number) => `${plan.year}-${String(plan.month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return (
    <div className="cal-wrap">
      <div className="cal">
        {WEEKDAY_LABELS.map((d) => <div key={d} className="cal-head">{d}</div>)}
        {cells.map((d, i) => (
          <div key={i} className={cx("cal-cell", !d && "cal-empty")}>
            {d && <span className="cal-day">{d}</span>}
            {d && plan.events?.filter((e) => e.date === iso(d)).map((e, n) => <span key={n} className="cal-event" title={e.title}>★ {e.title}</span>)}
            {d && items.filter((c) => c.date === iso(d)).map((c) => (
              <button key={c.id} className={"cal-item " + FORMAT_CLASS[c.format] + (c.designs?.length ? " cal-item-art" : "")} title={c.title} onClick={() => onPick(c.id)}>
                {c.designs?.length ? <DesignThumb design={c.designs[0]} files={files} redraw={redraw} className="cal-thumb" /> : null}
                <span className="cal-item-fmt">{FORMAT_LABELS[c.format]}</span><span className="cal-item-text">{c.title}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Excluir planejamento: pergunta se os posts dele também saem (e limpa tudo) ou ficam soltos na Produção. */
export function DeletePlanDialog({ plan, onClose, onDeleted }: { plan: Plan; onClose: () => void; onDeleted: () => void }) {
  const { p, contents, clients } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const posts = contents.data.filter((c) => c.planId === plan.id);
  const active = posts.filter((c) => c.status !== "ARCHIVED");
  const inProduction = active.filter((c) => c.status !== "IDEA").length;
  const name = `${MONTH_LABELS[plan.month - 1]} ${plan.year} · ${clients.data.find((c) => c.id === plan.clientId)?.name ?? ""}`;
  async function run(withPosts: boolean) {
    setBusy(withPosts ? "all" : "plan");
    try {
      for (const c of posts) {
        if (withPosts) await p.db!.doc(`contents/${c.id}`).delete();
        else await p.db!.doc(`contents/${c.id}`).update({ planId: null, updatedAt: now() });
      }
      await p.db!.doc(`plans/${plan.id}`).delete();
      await audit(p.db, p.userId, "plan.delete", "Plan", `Planejamento ${name} excluído${withPosts ? ` com ${posts.length} post(s)` : ` (posts mantidos: ${posts.length})`}`, { entityId: plan.id, clientId: plan.clientId });
      toast.ok(withPosts ? `Planejamento e ${posts.length} post(s) excluídos.` : "Planejamento excluído. Os posts continuam na Produção.");
      onDeleted();
    } catch (e) { toast.err(dbErrorMessage(e)); setBusy(null); }
  }
  return (
    <Modal title="Excluir planejamento" onClose={onClose}>
      <div className="stack">
        <p>Excluir o planejamento <strong className="cap">{name}</strong>?</p>
        {posts.length > 0 ? (
          <>
            <p className="small">Ele tem <strong>{active.length} post(s)</strong>{inProduction ? <> — {inProduction} já na Produção (com textos e designs)</> : null}{posts.length > active.length ? ` e ${posts.length - active.length} arquivado(s)` : ""}. O que fazer com eles?</p>
            <div className="stack-sm">
              <Button variant="danger" busy={busy === "all"} disabled={Boolean(busy)} onClick={() => run(true)}>Excluir o planejamento e todos os {posts.length} post(s)</Button>
              <p className="tiny muted">Apaga as pautas, textos, designs, comentários e histórico desses posts. Não dá para desfazer.</p>
              <Button busy={busy === "plan"} disabled={Boolean(busy)} onClick={() => run(false)}>Excluir só o planejamento e manter os posts</Button>
              <p className="tiny muted">Os posts continuam na Produção e no calendário, sem vínculo com um planejamento.</p>
            </div>
          </>
        ) : <Button variant="danger" busy={Boolean(busy)} onClick={() => run(true)}>Excluir planejamento</Button>}
        <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>Cancelar</Button>
      </div>
    </Modal>
  );
}

const IN_FEED = new Set(["FEED", "PHOTO", "CAROUSEL", "REELS"]);

/**
 * Prévia do grid do Instagram: como os posts do mês ficam no perfil (mais recente no topo, à esquerda).
 * Arraste um post sobre outro para trocar as datas e reorganizar o grid.
 */
function FeedPreview({ plan, items, files, redraw, onPick, canEdit }: { plan: Plan; items: Content[]; files: ClientFile[]; redraw: number; onPick: (id: string) => void; canEdit: boolean }) {
  const { p, clients } = useApp();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const client = clients.data.find((c) => c.id === plan.clientId);
  const posts = items.filter((c) => IN_FEED.has(c.format) && c.date).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const stories = items.filter((c) => c.format === "STORIES").length;
  async function swap(aId: string, bId: string) {
    const a = posts.find((x) => x.id === aId), b = posts.find((x) => x.id === bId);
    if (!a || !b || a.id === b.id) return;
    try {
      await p.db!.doc(`contents/${a.id}`).update({ date: b.date, updatedAt: now() });
      await p.db!.doc(`contents/${b.id}`).update({ date: a.date, updatedAt: now() });
      await audit(p.db, p.userId, "plan.reorder", "Plan", `Datas trocadas no grid: "${a.title}" ↔ "${b.title}"`, { entityId: plan.id, clientId: plan.clientId });
      toast.ok(`Trocado: “${a.title}” agora em ${fmtDate(b.date)} e “${b.title}” em ${fmtDate(a.date)}.`);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  return (
    <aside className="feed-preview" aria-label="Prévia do feed do Instagram">
      <div className="phone">
        <div className="ig-head">
          <ClientAvatar client={client} size={40} className="ig-avatar-img" />
          <div><strong className="small">{client?.name.toLowerCase().replace(/\s+/g, "")}</strong><p className="tiny muted">{posts.length} posts neste mês{stories ? ` · ${stories} stories (fora do grid)` : ""}</p></div>
        </div>
        <div className="ig-grid">
          {posts.map((c) => (
            <button key={c.id} className={cx("ig-tile", over === c.id && "ig-over", dragId === c.id && "ig-drag")} draggable={canEdit}
              onDragStart={() => setDragId(c.id)} onDragEnd={() => { setDragId(null); setOver(null); }}
              onDragOver={(e) => { if (canEdit && dragId) { e.preventDefault(); setOver(c.id); } }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); const from = dragId; setDragId(null); setOver(null); if (from) void swap(from, c.id); }}
              onClick={() => onPick(c.id)} title={`${fmtDate(c.date)} · ${c.title}`} aria-label={`${fmtDate(c.date)}: ${c.title}`}>
              {c.designs?.length ? <DesignThumb design={c.designs[0]} files={files} redraw={redraw} className="ig-canvas" /> : (
                <span className={"ig-empty " + FORMAT_CLASS[c.format]}><span className="tiny">{FORMAT_LABELS[c.format]}</span><span className="ig-title">{c.title}</span></span>
              )}
              <span className="ig-date">{c.date?.slice(8)}/{c.date?.slice(5, 7)}</span>
              {c.format === "CAROUSEL" && <span className="ig-badge" title="Carrossel">❐</span>}
              {c.format === "REELS" && <span className="ig-badge" title="Reels">▶</span>}
            </button>
          ))}
        </div>
      </div>
      <p className="tiny muted">{canEdit ? "Arraste um post sobre outro para trocar as datas. " : ""}Posts sem design aparecem como cartões. O mais recente fica no topo, à esquerda.</p>
    </aside>
  );
}

function ConfigEditor({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const { p } = useApp();
  const [config, setConfig] = useState<PlanConfig>(plan.config);
  const [busy, setBusy] = useState(false);
  async function save() {
    const err = validateConfig(config, plan.year, plan.month); if (err) return toast.err(err);
    setBusy(true);
    try { await p.db!.doc(`plans/${plan.id}`).update(clean({ config })); toast.ok("Configuração salva. Gere de novo para aplicar."); onDone(); }
    catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  return <div className="stack"><ConfigForm value={config} onChange={setConfig} /><div className="row"><Button variant="primary" busy={busy} onClick={save}>Salvar</Button><Button variant="ghost" onClick={onDone}>Cancelar</Button></div></div>;
}

function ItemModal({ plan, content, knowledge, editable, onClose, taken, nav }: { nav?: ModalNav; taken: string[]; plan: Plan; content: Content; knowledge: NonNullable<ReturnType<typeof useKnowledge>["knowledge"]>; editable: boolean; onClose: () => void }) {
  const { p, skills } = useApp();
  const [item, setItem] = useState(() => toItem(content));
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<EditableField[]>([]);
  const [instruction, setInstruction] = useState("");
  const [regen, setRegen] = useState(false);
  useEffect(() => setItem(toItem(content)), [content.updatedAt]);
  const set = <K extends keyof PlanItem>(k: K, v: PlanItem[K]) => setItem({ ...item, [k]: v });
  async function save() {
    setBusy(true);
    try {
      if (taken.includes(item.date)) { setBusy(false); return toast.err(`Já existe uma pauta em ${fmtDate(item.date)}. A regra é 1 publicação por dia: escolha outra data.`); }
      const [fixed] = normalizeItems([item], { ...plan.config, frequency: 1, formatCounts: undefined }, plan.year, plan.month);
      await p.db!.doc(`contents/${content.id}`).update(clean(itemToContent(fixed, content, p.userId, "HUMAN", "Edição manual")));
      toast.ok("Pauta salva (nova versão).");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function regenerate() {
    if (!fields.length) return toast.err("Marque os campos que o Claude deve reescrever.");
    setRegen(true);
    try {
      const changes = await regenerateFields(p.sample!, skills.data, knowledge, toItem(content), fields, instruction);
      const allowed = Object.fromEntries(fields.map((f) => [f, (changes as Record<string, unknown>)[f]]).filter(([, v]) => v !== undefined));
      const next = { ...toItem(content), ...allowed } as PlanItem;
      await p.db!.doc(`contents/${content.id}`).update(clean(itemToContent(next, content, p.userId, "AI", `Claude reescreveu: ${fields.map((f) => FIELD_LABELS[f]).join(", ")}`)));
      toast.ok("Campos regenerados; o resto foi preservado.");
      setFields([]); setInstruction("");
    } catch (e) { toast.err(sampleErrorMessage(e)); } finally { setRegen(false); }
  }
  const area = (k: "hook" | "approach" | "centralMessage" | "cta" | "audience" | "rationale", label: string) => (
    <Field label={label} id={"it-" + k}><textarea id={"it-" + k} rows={2} className="input" disabled={!editable} value={item[k]} onChange={(e) => set(k, e.target.value)} /></Field>
  );
  return (
    <Modal title={content.title} onClose={onClose} nav={nav} wide dirty={editable && (JSON.stringify(item) !== JSON.stringify(toItem(content)) || Boolean(instruction.trim()))}>
      <div className="split">
        <div className="stack grow-min">
          <div className="grid-2">
            <Field label="Título interno" id="it-title"><input id="it-title" className="input" disabled={!editable} value={item.title} onChange={(e) => set("title", e.target.value)} /></Field>
            <Field label="Tema" id="it-theme"><input id="it-theme" className="input" disabled={!editable} value={item.theme} onChange={(e) => set("theme", e.target.value)} /></Field>
            <Field label="Data" id="it-date"><input id="it-date" type="date" className="input" disabled={!editable} value={item.date} onChange={(e) => set("date", e.target.value)} /></Field>
            <Field label="Formato" id="it-format"><select id="it-format" className="input" disabled={!editable} value={item.format} onChange={(e) => set("format", e.target.value as PlanItem["format"])}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}</select></Field>
            <Field label="Funil" id="it-funnel"><select id="it-funnel" className="input" disabled={!editable} value={item.funnelStage} onChange={(e) => set("funnelStage", e.target.value as PlanItem["funnelStage"])}>{FUNNEL_STAGES.map((f) => <option key={f} value={f}>{FUNNEL_LABELS[f]}</option>)}</select></Field>
            <Field label="Tipo" id="it-type"><select id="it-type" className="input" disabled={!editable} value={item.contentType} onChange={(e) => set("contentType", e.target.value)}>{CONTENT_TYPES.map((f) => <option key={f} value={f}>{CONTENT_TYPE_LABELS[f]}</option>)}</select></Field>
          </div>
          {area("hook", "Gancho principal")}{area("approach", "Abordagem criativa")}{area("centralMessage", "Mensagem central")}{area("cta", "CTA")}{area("audience", "Público-alvo")}{area("rationale", "Justificativa estratégica")}
          {item.format !== "STORIES" && <Field label="Legenda do post" id="it-caption" hint="Complementa a peça: não repete o texto da arte, dos slides ou do vídeo"><textarea id="it-caption" rows={4} className="input" disabled={!editable} value={item.caption} onChange={(e) => set("caption", e.target.value)} /></Field>}
          <Field label="Estrutura (slides, cenas ou telas — uma por linha)" id="it-outline"><textarea id="it-outline" rows={4} className="input" disabled={!editable} value={item.outline.join("\n")} onChange={(e) => set("outline", e.target.value.split("\n"))} /></Field>
          {editable && <div className="row"><Button variant="primary" busy={busy} onClick={save}>Salvar pauta</Button></div>}
        </div>
        <div className="side stack">
          {editable && p.sample && (
            <Card title="Regenerar com Claude" sub="Só os campos marcados mudam">
              <div className="row wrap">{(Object.keys(FIELD_LABELS) as EditableField[]).map((f) => (
                <label key={f} className="check-pill"><input type="checkbox" checked={fields.includes(f)} onChange={() => setFields(fields.includes(f) ? fields.filter((x) => x !== f) : [...fields, f])} />{FIELD_LABELS[f]}</label>
              ))}</div>
              <input className="input" style={{ marginTop: 8 }} aria-label="Orientação" placeholder="Orientação (opcional): mais curto, mais comercial…" value={instruction} onChange={(e) => setInstruction(e.target.value)} />
              <Button style={{ marginTop: 8 }} busy={regen} onClick={regenerate}>{regen ? "O Claude está reescrevendo…" : "Regenerar"}</Button>
            </Card>
          )}
          <Card title="Histórico">
            <ul className="plain-list tiny">{[...(content.versions ?? [])].reverse().map((v) => <li key={v.n}>v{v.n} · {v.source === "AI" ? "Claude" : "manual"} · {v.note} · {fmtDateTime(v.at)}</li>)}</ul>
          </Card>
          {editable && <ConfirmButton variant="danger" label="Remover pauta" question="Remover do planejamento?" confirmLabel="Remover" onConfirm={async () => { await p.db!.doc(`contents/${content.id}`).update({ status: "ARCHIVED", archivedAt: now(), archivedFrom: content.status, updatedAt: now() }); onClose(); }} />}
        </div>
      </div>
    </Modal>
  );
}

const SUGGESTIONS = ["Gere mais ideias para o mês", "Transforme um feed em carrossel", "Crie uma abordagem mais comercial", "Distribua melhor os conteúdos no funil", "Sugira conteúdos com potencial de compartilhamento"];

function PlanChat({ plan, items, knowledge }: { plan: Plan; items: Content[]; knowledge: NonNullable<ReturnType<typeof useKnowledge>["knowledge"]> }) {
  const { p, skills } = useApp();
  const [turns, setTurns] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [turns.length, busy]);
  async function send(msg: string) {
    if (!msg.trim() || busy) return;
    const next = [...turns, { role: "user" as const, content: msg.trim() }];
    setTurns(next); setText(""); setBusy(true);
    try {
      const r = await planChat(p.sample!, skills.data, knowledge, plan.config, plan.year, plan.month, items.map(toItem), next.slice(-12));
      const byId = new Map(items.map((c) => [c.id, c]));
      const applied: string[] = [];
      const takenNow = items.map((c) => c.date ?? "").filter(Boolean);
      const place = (date: string, selfId?: string) => {
        const others = selfId ? takenNow.filter((_, i) => items[i].id !== selfId) : takenNow;
        return freeDateNear(date, others, plan.config, plan.year, plan.month);
      };
      for (const op of (r.operations ?? []) as ChatOperation[]) {
        // O sistema valida cada operação: só pautas deste planejamento, ainda em ideia
        if (op.action === "UPDATE" && op.id && byId.has(op.id) && op.changes) {
          const cur = byId.get(op.id)!;
          const [fixed] = normalizeItems([{ ...toItem(cur), ...op.changes } as PlanItem], { ...plan.config, frequency: 1, formatCounts: undefined }, plan.year, plan.month);
          const d = place(fixed.date, op.id);
          if (!d) { applied.push(`não mudei a data de "${cur.title}" (não há dia livre)`); fixed.date = cur.date ?? fixed.date; } else fixed.date = d;
          await p.db!.doc(`contents/${op.id}`).update(clean(itemToContent(fixed, cur, p.userId, "AI", `Chat: ${msg.slice(0, 80)}`)));
          applied.push(`atualizei "${cur.title}"`);
        } else if (op.action === "REMOVE" && op.id && byId.has(op.id)) {
          await p.db!.doc(`contents/${op.id}`).update({ status: "ARCHIVED", archivedAt: now(), archivedFrom: items.find((x) => x.id === op.id)?.status ?? "IDEA", updatedAt: now() });
          applied.push(`removi "${byId.get(op.id)!.title}"`);
        } else if (op.action === "ADD" && op.item?.title) {
          const [fixed] = normalizeItems([op.item], { ...plan.config, frequency: 1, formatCounts: undefined }, plan.year, plan.month);
          const d = place(fixed.date);
          if (!d) { applied.push(`não adicionei "${fixed.title}": não há dia livre no mês (máximo 1 por dia)`); continue; }
          fixed.date = d; takenNow.push(d);
          await p.db!.doc(`contents/${newId()}`).set(clean(itemToContent(fixed, { clientId: plan.clientId, planId: plan.id, status: "IDEA", position: 999, priority: "MEDIUM", createdAt: now(), comments: [], approvals: [] }, p.userId, "AI", `Chat: ${msg.slice(0, 80)}`)));
          applied.push(`adicionei "${fixed.title}"`);
        }
      }
      setTurns([...next, { role: "assistant", content: (r.reply ?? "") + (applied.length ? `\n\nFeito: ${applied.join("; ")}.` : "") }]);
      if (applied.length) await audit(p.db, p.userId, "plan.chat", "Plan", `Chat: ${msg.slice(0, 120)} → ${applied.join("; ")}`, { entityId: plan.id, clientId: plan.clientId });
    } catch (e) {
      setTurns([...next, { role: "assistant", content: sampleErrorMessage(e) }]);
    } finally { setBusy(false); }
  }
  return (
    <div className="card chat">
      <header className="card-head"><div><h2 className="card-title">Chat do planejamento</h2><p className="small muted">O Claude mexe só no que você pedir.</p></div></header>
      <div className="chat-list" ref={list}>
        {turns.length === 0 && SUGGESTIONS.map((s) => <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>)}
        {turns.map((t, i) => <div key={i} className={t.role === "user" ? "bubble bubble-me" : "bubble"}>{t.content}</div>)}
        {busy && <div className="bubble muted">Pensando…</div>}
      </div>
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <textarea id="chat-input" className="input" rows={2} aria-label="Mensagem" placeholder="Ex.: troque a pauta do dia 10 por algo de Natal" value={text} disabled={busy}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <Button variant="primary" type="submit" busy={busy}>Enviar</Button>
      </form>
    </div>
  );
}
