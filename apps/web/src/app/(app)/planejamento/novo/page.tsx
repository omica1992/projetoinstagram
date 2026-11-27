import { prisma } from "@mibia/db";
import { clientScope } from "@mibia/core";
import { DEFAULT_PLAN_CONFIG } from "@mibia/core/planning";
import { isInternalAiEnabled } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { CreatePlanForm } from "../_components/create-plan-form";

export const metadata = { title: "Novo planejamento" };

export default async function NewPlanPage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const user = await requireUser("plan.write");
  const { cliente } = await searchParams;
  const clients = await prisma.client.findMany({ where: { ...clientScope(user.actor), status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, contractedPostsPerMonth: true } });
  const next = new Date();
  next.setMonth(next.getMonth() + 1);
  const period = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
  const selected = clients.find((c) => c.id === cliente);
  return (
    <>
      <PageHeader title="Novo planejamento" description="Configure o mês. A IA analisa o histórico, datas, concorrentes e a base do cliente e monta o calendário completo." />
      <CreatePlanForm
        clients={clients}
        defaultClientId={selected?.id}
        defaultPeriod={period}
        aiOn={isInternalAiEnabled()}
        defaults={{ ...DEFAULT_PLAN_CONFIG, frequency: selected?.contractedPostsPerMonth ?? DEFAULT_PLAN_CONFIG.frequency }}
      />
    </>
  );
}
