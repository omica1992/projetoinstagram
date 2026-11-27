import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Agendador de publicações" };

export default async function Page() {
  await requireUser("schedule.write");
  return <ComingSoon title="Agendador de publicações" phase="Fase 4" description="Agendamento e publicação por cliente e rede." items={["Bloco por cliente com pendentes, programados e erros", "Agendamento em massa", "Integração com Instagram, Facebook, LinkedIn e TikTok"]} />;
}
