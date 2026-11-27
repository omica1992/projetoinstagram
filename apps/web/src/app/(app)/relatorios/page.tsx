import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Relatórios e desempenho" };

export default async function Page() {
  await requireUser("report.read");
  return <ComingSoon title="Relatórios e desempenho" phase="Fase 4" description="Métricas e análise de desempenho com IA." items={["Coleta de alcance, engajamento, salvamentos, retenção e cliques", "Análise por objetivo de cada publicação", "Recomendações para o próximo planejamento"]} />;
}
