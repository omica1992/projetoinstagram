import Link from "next/link";
import { prisma } from "@mibia/db";
import { can, PROFILE_COMPLETENESS_FIELDS, profileCompleteness } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { Card, ProgressBar } from "@/components/ui";
import { BasicsForm } from "./basics-form";

const FIELD_LABELS: Record<(typeof PROFILE_COMPLETENESS_FIELDS)[number], string> = {
  businessDescription: "Descrição do negócio",
  productsServices: "Produtos e serviços",
  differentiators: "Diferenciais",
  region: "Região de atuação",
  marketingGoals: "Objetivos de marketing",
  positioning: "Posicionamento",
  targetAudience: "Público-alvo",
  toneOfVoice: "Tom de voz",
  forbiddenWords: "Palavras proibidas",
  objections: "Objeções dos clientes",
};

export default async function ClientOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const profile = client.profile as Record<string, unknown> | null;
  const pct = profileCompleteness(profile);
  const missing = PROFILE_COMPLETENESS_FIELDS.filter((f) => {
    const v = profile?.[f];
    return Array.isArray(v) ? v.length === 0 : !(typeof v === "string" && v.trim());
  });
  const [docs, contents, images, visual, refs] = await Promise.all([
    prisma.clientDocument.count({ where: { clientId: id } }),
    prisma.content.count({ where: { clientId: id } }),
    prisma.asset.count({ where: { clientId: id, kind: { in: ["IMAGE", "VIDEO"] } } }),
    prisma.asset.count({ where: { clientId: id, kind: { notIn: ["IMAGE", "VIDEO"] } } }),
    prisma.reference.count({ where: { clientId: id } }),
  ]);
  const colors = Array.isArray(client.brand?.colors) ? client.brand.colors.length : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Dados básicos" className="lg:col-span-2">
        <BasicsForm
          clientId={client.id}
          canEdit={can(user.role, "client.write")}
          defaults={{ name: client.name, segment: client.segment ?? "", contractedPostsPerMonth: client.contractedPostsPerMonth ?? "", status: client.status }}
        />
      </Card>
      <div className="space-y-6">
        <Card title="Base de conhecimento">
          <div className="flex items-center gap-3"><ProgressBar value={pct} /><span className="text-sm font-semibold tabular-nums">{pct}%</span></div>
          {missing.length > 0 ? (
            <>
              <p className="mt-3 text-sm text-slate-600">Falta preencher, para a IA não gerar conteúdo genérico:</p>
              <ul className="mt-1 list-inside list-disc text-sm text-slate-500">{missing.map((f) => <li key={f}>{FIELD_LABELS[f]}</li>)}</ul>
              <Link href={`/clientes/${id}/conhecimento`} className="btn-secondary mt-3">Completar</Link>
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-600">Base completa.</p>
          )}
        </Card>
        <Card title="Resumo">
          <dl className="grid grid-cols-3 gap-y-4 text-center">
            {[
              ["Documentos", docs, "documentos"], ["Imagens", images, "imagens"], ["Referências", refs, "referencias"],
              ["Cores", colors, "identidade"], ["Biblioteca visual", visual, "identidade"], ["Conteúdos", contents, null],
            ].map(([label, value, tab]) => (
              <div key={label as string}>
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="text-lg font-semibold">{tab ? <Link href={`/clientes/${id}/${tab}`} className="hover:text-brand-700">{value}</Link> : value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  );
}
