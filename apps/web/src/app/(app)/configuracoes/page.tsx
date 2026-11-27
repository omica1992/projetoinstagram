import { prisma } from "@mibia/db";
import { can, ROLE_LABELS } from "@mibia/core";
import { aiMode } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { formatDateTime, formatUsd } from "@/lib/utils";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { toggleUserAction } from "./actions";
import { UserForm } from "./user-form";

export const metadata = { title: "Configurações" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireUser("ai.settings");
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [users, clients, routes, byClient, byTask, recent] = await Promise.all([
    prisma.user.findMany({ where: { agencyId: user.agencyId }, orderBy: { name: "asc" }, include: { clientAccess: { include: { client: { select: { name: true } } } } } }),
    prisma.client.findMany({ where: { agencyId: user.agencyId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.modelRoute.findMany({ where: { agencyId: user.agencyId }, orderBy: { task: "asc" } }),
    prisma.aiRun.groupBy({ by: ["clientId"], where: { agencyId: user.agencyId, createdAt: { gte: monthStart } }, _sum: { costUsd: true, inputTokens: true, outputTokens: true }, _count: true }),
    prisma.aiRun.groupBy({ by: ["task"], where: { agencyId: user.agencyId, createdAt: { gte: monthStart } }, _sum: { costUsd: true }, _count: true }),
    prisma.aiRun.findMany({ where: { agencyId: user.agencyId }, orderBy: { createdAt: "desc" }, take: 15, include: { client: { select: { name: true } }, skills: { include: { skillVersion: { include: { skill: { select: { name: true } } } } } } } }),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const roles = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));
  const total = byClient.reduce((s, r) => s + (r._sum.costUsd ?? 0), 0);

  return (
    <>
      <PageHeader title="Configurações" description="Usuários, modelos de IA por tarefa e consumo." />
      {aiMode() === "off" && (
        <div className="mb-6"><Alert>A IA interna está <strong>desligada</strong>: o trabalho de IA é feito pelo seu Claude através do <a href="/conector" className="underline">Conector do Claude</a>, sem custo de API. O consumo abaixo mostra só execuções internas.</Alert></div>
      )}
      {aiMode() === "mock" && (
        <div className="mb-6"><Alert>A IA interna está em <strong>modo simulado</strong> (testes). As execuções são registradas, mas não chamam o Claude nem geram custo.</Alert></div>
      )}

      <div className="space-y-6">
        <Card title="Consumo de IA no mês" description={`Total: ${formatUsd(total)}`}>
          <div className="grid gap-6 md:grid-cols-2">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="pb-2">Cliente</th><th className="pb-2 text-right">Execuções</th><th className="pb-2 text-right">Custo</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {byClient.length === 0 && <tr><td colSpan={3} className="py-2 text-slate-500">Nenhuma execução neste mês.</td></tr>}
                {byClient.map((r) => (
                  <tr key={r.clientId ?? "geral"}><td className="py-1.5">{r.clientId ? clientName.get(r.clientId) : "Geral"}</td><td className="text-right tabular-nums">{r._count}</td><td className="text-right tabular-nums">{formatUsd(r._sum.costUsd ?? 0)}</td></tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="pb-2">Tarefa</th><th className="pb-2 text-right">Execuções</th><th className="pb-2 text-right">Custo</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {byTask.length === 0 && <tr><td colSpan={3} className="py-2 text-slate-500">—</td></tr>}
                {byTask.map((r) => (
                  <tr key={r.task}><td className="py-1.5">{r.task}</td><td className="text-right tabular-nums">{r._count}</td><td className="text-right tabular-nums">{formatUsd(r._sum.costUsd ?? 0)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Modelo padrão por tarefa" description="Avançado para planejamento e análises; intermediário para produção; rápido para classificações.">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="pb-2">Tarefa</th><th className="pb-2">Modelo</th><th className="pb-2">Esforço</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {routes.map((r) => <tr key={r.id}><td className="py-1.5">{r.task}</td><td className="font-mono text-xs">{r.model}</td><td>{r.effort}</td></tr>)}
            </tbody>
          </table>
        </Card>

        <Card title="Histórico de solicitações à IA" description="Últimas 15 execuções, com Skills usadas.">
          {recent.length === 0 ? <p className="text-sm text-slate-500">Nenhuma execução ainda.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {recent.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-32 text-xs text-slate-500">{formatDateTime(r.createdAt)}</span>
                  <span className="font-medium">{r.task}</span>
                  <span className="text-slate-500">{r.client?.name ?? "Geral"}</span>
                  {r.skills.map((s) => <Badge key={s.skillVersionId}>{s.skillVersion.skill.name}</Badge>)}
                  <span className="ml-auto flex items-center gap-2">
                    {r.mocked && <Badge tone="amber">simulado</Badge>}
                    {r.status === "ERROR" && <Badge tone="red">erro</Badge>}
                    <span className="tabular-nums text-xs text-slate-500">{r.inputTokens + r.outputTokens} tokens · {formatUsd(r.costUsd)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {can(user.role, "user.manage") && (
          <>
            <Card title="Usuários">
              <ul className="divide-y divide-slate-100 text-sm">
                {users.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{u.name} {!u.active && <Badge tone="red">inativo</Badge>}</p>
                      <p className="text-xs text-slate-500">{u.email}{u.clientAccess.length > 0 && ` · clientes: ${u.clientAccess.map((a) => a.client.name).join(", ")}`}</p>
                    </div>
                    <Badge tone="blue">{ROLE_LABELS[u.role]}</Badge>
                    {u.id !== user.id && (
                      <form action={toggleUserAction.bind(null, u.id)}><button className="text-xs text-slate-500 hover:text-slate-900">{u.active ? "Desativar" : "Reativar"}</button></form>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Novo usuário"><UserForm roles={roles} clients={clients} /></Card>
          </>
        )}
      </div>
    </>
  );
}
