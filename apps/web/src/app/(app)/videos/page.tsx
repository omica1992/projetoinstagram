import { requireUser } from "@/lib/auth";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Editor de vídeos" };

export default async function Page() {
  await requireUser("video.write");
  return <ComingSoon title="Editor de vídeos" phase="Fase 2" description="Edição de vídeos por comandos em linguagem natural." items={["Upload, transcrição e identificação de melhores trechos", "Comandos como \"remova pausas longas\" e \"transforme em 9:16\"", "Prévia para aprovação e render com FFmpeg"]} />;
}
