import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@mibia/db";
import { can, clientScope, profileCompleteness } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { Badge, EmptyState, PageHeader, ProgressBar } from "@/components/ui";

export const metadata = { title: "Clientes" };

const STATUS = { ACTIVE: { label: "Ativo", tone: "green" }, PAUSED: { label: "Pausado", tone: "amber" }, ARCHIVED: { label: "Arquivado", tone: "gray" } } as const;

export default async function ClientsPage() {
  const user = await requireUser("client.read");
  const clients = await prisma.client.findMany({
    where: clientScope(user.actor),
    orderBy: [{ status: "asc" }, { name: "asc" }],
    include: { profile: true, _count: { select: { documents: true, contents: true } } },
  });
  const canCreate = can(user.role, "client.write");

  return (
    <>
      <PageHeader
        title="Clientes"
        description="Cada cliente tem sua própria base de conhecimento, usada pela IA em todas as atividades."
        actions={canCreate && <Link href="/clientes/novo" className="btn-primary"><Plus className="h-4 w-4" /> Novo cliente</Link>}
      />
      {clients.length === 0 ? (
        <EmptyState title="Nenhum cliente cadastrado" description="Cadastre um cliente e preencha a base de conhecimento para a IA trabalhar com contexto." action={canCreate && <Link href="/clientes/novo" className="btn-primary">Cadastrar cliente</Link>} />
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Cliente</th>
                <th className="hidden px-4 py-3 sm:table-cell">Segmento</th>
                <th className="px-4 py-3">Status</th>
                <th className="hidden w-48 px-4 py-3 md:table-cell">Base de conhecimento</th>
                <th className="hidden px-4 py-3 text-right lg:table-cell">Conteúdos</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {clients.map((c) => {
                const pct = profileCompleteness(c.profile as Record<string, unknown> | null);
                const st = STATUS[c.status];
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3"><Link href={`/clientes/${c.id}`} className="font-medium text-slate-900 hover:text-brand-700">{c.name}</Link></td>
                    <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">{c.segment ?? "—"}</td>
                    <td className="px-4 py-3"><Badge tone={st.tone}>{st.label}</Badge></td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <div className="flex items-center gap-2"><ProgressBar value={pct} /><span className="w-9 text-right text-xs tabular-nums text-slate-500">{pct}%</span></div>
                    </td>
                    <td className="hidden px-4 py-3 text-right tabular-nums text-slate-600 lg:table-cell">{c._count.contents}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
