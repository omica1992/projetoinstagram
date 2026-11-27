import { can } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { KnowledgeForm } from "./knowledge-form";

export default async function KnowledgePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const p = client.profile;
  const personas = Array.isArray(p?.personas) ? (p.personas as { name?: string; description?: string }[]) : [];
  return (
    <KnowledgeForm
      clientId={client.id}
      canEdit={can(user.role, "knowledge.write")}
      defaults={{
        businessDescription: p?.businessDescription ?? "",
        productsServices: p?.productsServices ?? "",
        differentiators: p?.differentiators ?? "",
        region: p?.region ?? "",
        website: p?.website ?? "",
        marketingGoals: p?.marketingGoals ?? "",
        positioning: p?.positioning ?? "",
        targetAudience: p?.targetAudience ?? "",
        personas: personas.map((x) => `${x.name ?? ""} | ${x.description ?? ""}`).join("\n"),
        toneOfVoice: p?.toneOfVoice ?? "",
        language: p?.language ?? "",
        recommendedWords: (p?.recommendedWords ?? []).join("\n"),
        forbiddenWords: (p?.forbiddenWords ?? []).join("\n"),
        communicationRestrictions: p?.communicationRestrictions ?? "",
        objections: p?.objections ?? "",
        currentOffers: p?.currentOffers ?? "",
        mainCompetitors: p?.mainCompetitors ?? "",
      }}
    />
  );
}
