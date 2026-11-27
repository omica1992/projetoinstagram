import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { prisma } from "@mibia/db";
import { can, canAccessClient } from "@mibia/core";
import { FUNNEL_LABELS, MONTH_LABELS, planConfigSchema } from "@mibia/core/planning";
import { contentToItem, EDITABLE_FIELDS, FIELD_LABELS, isInternalAiEnabled } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { cn, formatDateTime } from "@/lib/utils";
import { Alert, Badge, Card } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { approvePlanAction, generatePlanAction, removeItemAction } from "../actions";
import { ListView, MonthCalendar, type CalItem } from "../_components/calendar";
import { ChatPanel } from "../_components/chat-panel";
import { ConfigEditForm } from "../_components/config-edit-form";
import { ItemEditForm, RegenerateForm } from "../_components/item-forms";
import { PLAN_STATUS } from "../_components/labels";

export const dynamic = "force-dynamic";

type Strategy = {
  objectives?: { goal: string; metric: string; rationale: string }[];
  positioningFocus?: string;
  keyMessages?: string[];
  pillars?: { name: string; description: string }[];
  review?: { score: number; summary: string; approved: boolean; issues: { itemIndex: number; severity: string; problem: string; fix: string }[] };
  competitorInsights?: { summary: string } | null;
  mocked?: boolean;
};

export default async function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string; semana?: string; item?: string; config?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser("plan.read");
  const plan = await prisma.contentPlan.findUnique({
    where: { id },
    include: {
      client: true,
      calendarEvents: { orderBy: { date: "asc" } },
      contents: { where: { status: { not: "ARCHIVED" } }, include: { currentVersion: true }, orderBy: [{ plannedDate: "asc" }, { position: "asc" }] },
    },
  });
  if (!plan || !canAccessClient(user.actor, plan.client)) notFound();

  const config = planConfigSchema.safeParse(plan.config);
  const strategy = (plan.strategy ?? null) as Strategy | null;
  const canWrite = can(user.role, "plan.write");
  const aiOn = isInternalAiEnabled();
  const editable = canWrite && plan.status !== "APPROVED" && plan.status !== "GENERATING";
  const thread = await prisma.chatThread.findFirst({ where: { planId: plan.id, userId: user.id }, include: { messages: { orderBy: { createdAt: "asc" } } } });

  const items: CalItem[] = plan.contents.map((c) => ({
    id: c.id, title: c.title, date: c.plannedDate?.toISOString().slice(0, 10) ?? "", format: c.format, funnelStage: c.funnelStage, status: c.status, theme: c.theme, objective: c.objective,
  }));
  const events = plan.calendarEvents.map((e) => ({ id: e.id, date: e.date.toISOString().slice(0, 10), title: e.title, kind: e.kind }));
  const view = sp.view === "lista" ? "lista" : sp.view === "semana" ? "semana" : "mes";
  const base = `/planejamento/${plan.id}`;
  const href = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ view: sp.view, semana: sp.semana, ...patch }).filter(([, v]) => v) as [string, string][]).toString();
    return q ? `${base}?${q}` : base;
  };
  const selected = sp.item ? plan.contents.find((c) => c.id === sp.item) : undefined;
  const versions = selected ? await prisma.contentVersion.findMany({ where: { contentId: selected.id }, orderBy: { number: "desc" }, take: 10 }) : [];
  const funnelCount = { TOP: 0, MIDDLE: 0, BOTTOM: 0 } as Record<string, number>;
  items.forEach((i) => i.funnelStage && funnelCount[i.funnelStage]++);
  const st = PLAN_STATUS[plan.status];

  return (
    <>
      <AutoRefresh active={plan.status === "GENERATING"} intervalMs={3000} />
      <Link href="/planejamento" className="text-sm text-slate-500 hover:underline">← Planejamentos</Link>
      <div className="mb-6 mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold capitalize tracking-tight">{MONTH_LABELS[plan.month - 1]} {plan.year}</h1>
            <Badge tone={st.tone}>{st.label}</Badge>
            {strategy?.mocked && <Badge tone="amber">IA simulada</Badge>}
          </div>
          <Link href={`/clientes/${plan.clientId}`} className="text-sm text-slate-500 hover:underline">{plan.client.name}</Link>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && aiOn && can(user.role, "ai.use") && (
            <form action={generatePlanAction.bind(null, plan.id)}>
              {plan.contents.length ? (
                <ConfirmButton message="Gerar de novo substitui todas as pautas não aprovadas deste mês. Continuar?" className="btn-secondary"><RefreshCw className="h-4 w-4" /> Gerar de novo</ConfirmButton>
              ) : (
                <button className="btn-primary"><Sparkles className="h-4 w-4" /> Gerar com IA</button>
              )}
            </form>
          )}
          {plan.status === "IN_REVIEW" && can(user.role, "plan.approve") && plan.contents.length > 0 && (
            <form action={approvePlanAction.bind(null, plan.id)}>
              <ConfirmButton message={`Aprovar e enviar ${plan.contents.length} pautas para a produção?`} className="btn-primary"><Check className="h-4 w-4" /> Aprovar e enviar para produção</ConfirmButton>
            </form>
          )}
        </div>
      </div>

      {plan.status === "GENERATING" && (
        <div className="mb-6"><Alert>Os agentes de estratégia, datas, concorrentes, conteúdo e revisão estão trabalhando. Esta página se atualiza sozinha.</Alert></div>
      )}
      {plan.generationError && plan.status !== "GENERATING" && (
        <div className="mb-6"><Alert tone="error">A última geração falhou: {plan.generationError}. Você pode tentar de novo.</Alert></div>
      )}
      {plan.status === "APPROVED" && (
        <div className="mb-6"><Alert tone="success">Aprovado em {formatDateTime(plan.approvedAt)}. As pautas estão na produção (coluna Copy do Kanban).</Alert></div>
      )}
      {!config.success && <div className="mb-6"><Alert tone="error">Configuração inválida: corrija abaixo antes de gerar.</Alert></div>}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          {strategy && (
            <Card title="Estratégia do mês" description={strategy.positioningFocus}>
              <div className="grid gap-4 text-sm md:grid-cols-3">
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Objetivos</p>
                  <ul className="space-y-1">{strategy.objectives?.map((o, i) => <li key={i}><span className="font-medium">{o.goal}</span> <span className="text-slate-500">— {o.metric}</span></li>)}</ul>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Pilares</p>
                  <ul className="space-y-1">{strategy.pillars?.map((p, i) => <li key={i}><span className="font-medium">{p.name}</span> <span className="text-slate-500">— {p.description}</span></li>)}</ul>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Distribuição</p>
                  <p>{Object.entries(funnelCount).map(([k, v]) => `${FUNNEL_LABELS[k as keyof typeof FUNNEL_LABELS]}: ${v}`).join(" · ")}</p>
                  {strategy.review && <p className="mt-2"><span className="font-medium">Revisão da IA: {strategy.review.score}/10.</span> <span className="text-slate-500">{strategy.review.summary}</span></p>}
                </div>
              </div>
              {strategy.review?.issues?.length ? (
                <ul className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-sm">
                  {strategy.review.issues.map((i, k) => <li key={k} className={i.severity === "blocking" ? "text-red-700" : "text-slate-600"}>• {i.itemIndex >= 0 ? `Pauta ${i.itemIndex + 1}: ` : ""}{i.problem} → {i.fix}</li>)}
                </ul>
              ) : null}
            </Card>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            {([["mes", "Mês"], ["semana", "Semana"], ["lista", "Lista"]] as const).map(([v, l]) => (
              <Link key={v} href={href({ view: v === "mes" ? undefined : v, semana: v === "semana" ? sp.semana ?? "1" : undefined, item: undefined })} className={cn("rounded-full border px-3 py-1", view === v ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-200 bg-white")}>{l}</Link>
            ))}
            {view === "semana" && [1, 2, 3, 4, 5, 6].map((w) => (
              <Link key={w} href={href({ view: "semana", semana: String(w) })} className={cn("rounded px-2 py-1", (sp.semana ?? "1") === String(w) ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100")}>S{w}</Link>
            ))}
            <span className="ml-auto text-slate-500">{items.length} pautas · {events.length} datas</span>
          </div>

          {view === "lista" ? (
            <ListView items={items} itemHref={(i) => href({ item: i })} />
          ) : (
            <MonthCalendar year={plan.year} month={plan.month} items={items} events={events} itemHref={(i) => href({ item: i })} weekFilter={view === "semana" ? Number(sp.semana ?? 1) : undefined} />
          )}

          {selected && (
            <Card
              title={selected.title}
              description={`Versão ${versions[0]?.number ?? 1} · ${selected.status === "IDEA" ? "no planejamento" : "na produção"}`}
              actions={<Link href={href({ item: undefined })} className="text-sm text-slate-500 hover:underline">Fechar</Link>}
            >
              <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
                <ItemEditForm planId={plan.id} item={contentToItem(selected)} readOnly={!editable || selected.status !== "IDEA"} />
                <div className="space-y-6">
                  {editable && aiOn && selected.status === "IDEA" && can(user.role, "ai.use") && (
                    <RegenerateForm planId={plan.id} itemId={selected.id} fields={EDITABLE_FIELDS.map((f) => ({ value: f, label: FIELD_LABELS[f] }))} />
                  )}
                  <div>
                    <p className="mb-2 text-sm font-semibold">Histórico</p>
                    <ul className="space-y-1 text-xs text-slate-600">
                      {versions.map((v) => <li key={v.id}>v{v.number} · {v.source === "AI" ? "IA" : "manual"} · {v.changeNote} · {formatDateTime(v.createdAt)}</li>)}
                    </ul>
                  </div>
                  {editable && selected.status === "IDEA" && (
                    <form action={removeItemAction.bind(null, plan.id, selected.id)}>
                      <ConfirmButton message="Remover esta pauta do planejamento?" className="btn-danger"><Trash2 className="h-4 w-4" /> Remover pauta</ConfirmButton>
                    </form>
                  )}
                </div>
              </div>
            </Card>
          )}

          {canWrite && plan.status !== "APPROVED" && (
            <details className="card p-5" open={!plan.contents.length && plan.status === "DRAFT"}>
              <summary className="cursor-pointer font-semibold">Configuração do planejamento</summary>
              <div className="mt-4">
                {config.success ? <ConfigEditForm planId={plan.id} defaults={config.data} /> : <p className="text-sm text-red-600">Configuração inválida.</p>}
              </div>
            </details>
          )}
        </div>

        <div className="space-y-6">
          {!aiOn && canWrite && plan.status !== "APPROVED" && (
            <Card title="Trabalhe com o Claude" description="A IA desta plataforma roda no seu Claude, pelo conector da Mibia.">
              <p className="text-sm text-slate-600">No claude.ai ou no Claude Desktop, peça por exemplo:</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {[
                  `Crie o planejamento de ${MONTH_LABELS[plan.month - 1]} da ${plan.client.name}`,
                  "Transforme a pauta do dia 10 em carrossel",
                  "Deixe as pautas de fundo de funil mais comerciais",
                ].map((t) => <li key={t} className="rounded bg-slate-50 px-2 py-1.5 text-slate-700">“{t}”</li>)}
              </ul>
              <p className="mt-3 text-xs text-slate-500">O Claude lê a base do cliente, aplica as Skills e grava aqui. Atualize a página para ver.</p>
            </Card>
          )}
          {aiOn && can(user.role, "ai.use") && (
            <ChatPanel
              planId={plan.id}
              disabled={!editable || plan.status !== "IN_REVIEW"}
              messages={(thread?.messages ?? []).map((m) => ({ id: m.id, role: m.role, text: (m.content as { text?: string }).text ?? "" }))}
            />
          )}
          {events.length > 0 && (
            <Card title="Datas do mês">
              <ul className="space-y-1 text-sm">{events.map((e) => <li key={e.id}><span className="tabular-nums text-slate-500">{e.date.slice(8)}/{e.date.slice(5, 7)}</span> {e.title}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
