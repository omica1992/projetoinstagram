import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@mibia/db";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { Badge, Card } from "@/components/ui";

const CONTEXT_LABEL: Record<string, string> = {
  profile: "Perfil e base de conhecimento", brand: "Identidade visual", preferences: "Preferências aprendidas", history: "Histórico de conteúdos",
  plans: "Planejamentos anteriores", references: "Referências", assets: "Banco de imagens", competitors: "Concorrentes", trends: "Tendências",
  metrics: "Métricas", documents: "Documentos",
};

function List({ items }: { items: string[] }) {
  return <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">{items.map((i) => <li key={i}>{i}</li>)}</ul>;
}

export default async function SkillDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser("skill.read");
  const skill = await prisma.skill.findUnique({
    where: { agencyId_slug: { agencyId: user.agencyId, slug } },
    include: { activeVersion: true, versions: { orderBy: { version: "desc" } } },
  });
  if (!skill || !skill.activeVersion) notFound();
  const v = skill.activeVersion;

  return (
    <>
      <Link href="/skills" className="text-sm text-slate-500 hover:underline">← Skills</Link>
      <div className="mb-6 mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{skill.name}</h1>
        <Badge tone="blue">v{v.version}</Badge>
        {skill.active ? <Badge tone="green">Ativa</Badge> : <Badge>Inativa</Badge>}
      </div>
      <p className="mb-6 max-w-3xl text-slate-600">{v.description}</p>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Especialidade"><p className="text-sm text-slate-700">{v.expertise}</p></Card>
          <Card title="Metodologia"><pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{v.methodology}</pre></Card>
          <Card title="Critérios de qualidade"><List items={v.qualityCriteria} /></Card>
          <Card title="Restrições"><List items={v.constraints} /></Card>
          <Card title="Formato de saída"><code className="block whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs">{v.outputFormat}</code></Card>
          <Card title="Exemplos"><pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{typeof v.examples === "string" ? v.examples : JSON.stringify(v.examples, null, 2)}</pre></Card>
        </div>
        <div className="space-y-6">
          <Card title="Contexto consultado"><List items={v.requiredContext.map((c) => CONTEXT_LABEL[c] ?? c)} /></Card>
          <Card title="Ferramentas"><div className="flex flex-wrap gap-1.5">{v.allowedTools.map((t) => <Badge key={t}>{t}</Badge>)}</div></Card>
          <Card title="Critérios de validação"><List items={v.validationRules} /></Card>
          <Card title="Versões">
            <ul className="space-y-2 text-sm">
              {skill.versions.map((x) => (
                <li key={x.id} className="flex items-center justify-between">
                  <span>v{x.version} · {x.changeNote ?? "—"}</span>
                  <span className="text-xs text-slate-500">{x.id === v.id ? "ativa" : x.status.toLowerCase()} · {formatDate(x.createdAt)}</span>
                </li>
              ))}
            </ul>
            <p className="hint mt-3">Edição, novas versões e teste lado a lado chegam na etapa 3 da Fase 1.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
