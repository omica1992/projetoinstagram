import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Planejamento de conteúdo" };

export default async function Page() {
  await requireUser("plan.read");
  return <ComingSoon title="Planejamento de conteúdo" phase="Fase 1 · etapa 3" description="Calendário editorial e geração do planejamento mensal com IA." items={["Configuração do planejamento (período, frequência, formatos, funil, objetivos, temas, CTA, restrições)", "Geração com subagentes de estratégia, tendências, concorrentes, conteúdo e revisão", "Calendário mensal, semanal e em lista com datas sazonais", "Chat de IA e regeneração por campo", "Aprovação envia os conteúdos para o Kanban"]} />;
}
