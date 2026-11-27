import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@mibia/db";
import { can, clientOwnedScope } from "@mibia/core";
import { MONTH_LABELS } from "@mibia/core/planning";
import { requireUser } from "@/lib/auth";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { PLAN_STATUS } from "./_components/labels";

export const metadata = { title: "Planejamento" };
export const dynamic = "force-dynamic";

export default async function PlansPage() {
  const user = await requireUser("plan.read");
  const plans = await prisma.contentPlan.findMany({
    where: clientOwnedScope(user.actor),
    orderBy: [{ year: "desc" }, { month: "desc" }],
    include: { client: { select: { name: true } }, _count: { select: { contents: { where: { status: { not: "ARCHIVED" } } } } } },
    take: 200,
  });
  const canWrite = can(user.role, "plan.write");
  return (
    <>
      <PageHeader
        title="Planejamento de conteúdo"
        description="Calendários editoriais mensais por cliente, gerados e ajustados com IA."
        actions={canWrite && <Link href="/planejamento/novo" className="btn-primary"><Plus className="h-4 w-4" /> Novo planejamento</Link>}
      />
      {plans.length === 0 ? (
        <EmptyState title="Nenhum planejamento ainda" description="Crie o planejamento do próximo mês de um cliente." action={canWrite && <Link href="/planejamento/novo" className="btn-primary">Criar planejamento</Link>} />
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Mês</th><th className="px-4 py-3">Cliente</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Pautas</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {plans.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3"><Link href={`/planejamento/${p.id}`} className="font-medium capitalize hover:text-brand-700">{MONTH_LABELS[p.month - 1]} {p.year}</Link></td>
                  <td className="px-4 py-3 text-slate-600">{p.client.name}</td>
                  <td className="px-4 py-3"><Badge tone={PLAN_STATUS[p.status].tone}>{PLAN_STATUS[p.status].label}</Badge></td>
                  <td className="px-4 py-3 text-right tabular-nums">{p._count.contents}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
