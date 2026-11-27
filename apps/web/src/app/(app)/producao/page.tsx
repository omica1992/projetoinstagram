import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Produção / Kanban" };

export default async function Page() {
  await requireUser("content.read");
  return <ComingSoon title="Produção / Kanban" phase="Fase 1 · etapa 4" description="Cards de produção do planejamento aprovado até a publicação." items={["Colunas Copy, Design, Validação, Aprovado, Programar, Concluído com arrastar e soltar", "Tela do card com briefing, copy, roteiro, legenda, arquivos, histórico, comentários e aprovações", "Ações em massa: gerar copies, revisar com IA, aprovar, alterar responsável e datas", "Rejeição com motivo alimentando as preferências do cliente"]} />;
}
