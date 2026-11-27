import Link from "next/link";
import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import {
  clientScope, computeAlerts, computeIndicators, DEFAULT_ALERT_OPTIONS, loadClientSnapshots, sortAlerts,
} from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

const SEVERITY = {
  CRITICAL: { icon: OctagonAlert, cls: "text-red-600" },
  WARNING: { icon: AlertTriangle, cls: "text-amber-600" },
  INFO: { icon: Info, cls: "text-brand-600" },
} as const;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const user = await requireUser();
  const { erro } = await searchParams;
  const now = new Date();
  const snapshots = await loadClientSnapshots(clientScope(user.actor));
  const ind = computeIndicators(snapshots, now);
  const alerts = sortAlerts(snapshots.flatMap((s) => computeAlerts(s, { now, ...DEFAULT_ALERT_OPTIONS })));
  const clientNames = new Map(snapshots.map((s) => [s.clientId, s.clientName]));

  const tiles = [
    { label: "Clientes ativos", value: ind.activeClients },
    { label: "Planejados no mês", value: ind.plannedThisMonth },
    { label: "Aguardando criação", value: ind.awaitingCreation },
    { label: "Em produção", value: ind.inProduction },
    { label: "Aguardando aprovação", value: ind.awaitingApproval },
    { label: "Aprovados sem agendamento", value: ind.approvedNotScheduled },
    { label: "Programados", value: ind.scheduled },
    { label: "Publicados no mês", value: ind.published },
    { label: "Atrasados", value: ind.late, danger: ind.late > 0 },
  ];

  return (
    <>
      <PageHeader title={`Olá, ${user.name.split(" ")[0]}`} description="Visão geral da operação de marketing de todos os clientes." />
      {erro === "permissao" && <div className="mb-4"><Alert tone="error">Seu perfil não tem acesso àquela área.</Alert></div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="card px-4 py-3">
            <p className="text-xs font-medium text-slate-500">{t.label}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${t.danger ? "text-red-600" : ""}`}>{t.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Alertas" description="Gerados a partir dos dados atuais do sistema" className="lg:col-span-2">
          {snapshots.length === 0 ? (
            <EmptyState title="Nenhum cliente ativo" description="Cadastre o primeiro cliente para começar." action={<Link className="btn-primary" href="/clientes/novo">Cadastrar cliente</Link>} />
          ) : alerts.length === 0 ? (
            <p className="text-sm text-slate-500">Tudo em dia. Nenhum alerta no momento.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {alerts.map((a, i) => {
                const { icon: Icon, cls } = SEVERITY[a.severity];
                return (
                  <li key={`${a.clientId}-${a.kind}-${i}`} className="flex items-start gap-3 py-2.5">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cls}`} />
                    <div className="min-w-0 flex-1 text-sm">
                      <p>{a.message}</p>
                      <Link href={`/clientes/${a.clientId}`} className="text-xs text-slate-500 hover:underline">{clientNames.get(a.clientId)}</Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Insights da IA" description="Sugestões automáticas">
          <p className="text-sm text-slate-500">
            Temas, tendências, formatos pouco usados e reaproveitamento de conteúdos aparecem aqui a partir da etapa de planejamento com IA e da Fase 3.
          </p>
        </Card>
      </div>
    </>
  );
}
