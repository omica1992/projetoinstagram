import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Tendências e inteligência de mercado" };

export default async function Page() {
  await requireUser("plan.read");
  return <ComingSoon title="Tendências e inteligência de mercado" phase="Fase 3" description="Central de tendências personalizada por cliente." items={["Pesquisa periódica com fonte e data", "Relevância e sugestão de abordagem por cliente", "Botão Transformar em conteúdo"]} />;
}
