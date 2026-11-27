import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@mibia/db";
import { can, clientScope } from "@mibia/core";
import { isInternalAiEnabled } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { formatDate, formatUsd } from "@/lib/utils";
import { Badge, Card } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { publishVersionAction, toggleSkillAction } from "../actions";
import { TestForm, VersionForm } from "./skill-forms";

const CONTEXT_LABEL: Record<string, string> = {
  profile: "Perfil e base de conhecimento", brand: "Identidade visual", preferences: "Preferências aprendidas", history: "Histórico de conteúdos",
  plans: "Planejamentos anteriores", references: "Referências", assets: "Banco de imagens", competitors: "Concorrentes", trends: "Tendências",
  metrics: "Métricas", documents: "Documentos",
};
const STATUS = { PUBLISHED: { label: "ativa", tone: "green" }, DRAFT: { label: "rascunho", tone: "amber" }, RETIRED: { label: "anterior", tone: "gray" } } as const;

function List({ items }: { items: string[] }) {
  return <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">{items.map((i) => <li key={i}>{i}</li>)}</ul>;
}

export default async function SkillDetailPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ v?: string }> }) {
  const { slug } = await params;
  const { v: versionParam } = await searchParams;
  const user = await requireUser("skill.read");
  const skill = await prisma.skill.findUnique({
    where: { agencyId_slug: { agencyId: user.agencyId, slug } },
    include: { activeVersion: true, versions: { orderBy: { version: "desc" } } },
  });
  if (!skill || !skill.activeVersion) notFound();
  const shown = skill.versions.find((x) => String(x.version) === versionParam) ?? skill.activeVersion;
  const canWrite = can(user.role, "skill.write");

  // Desempenho por versão: execuções, erros e custo médio (taxa de aprovação dos conteúdos entra com o Kanban)
  const stats = await Promise.all(
    skill.versions.map(async (ver) => {
      const runs = await prisma.aiRun.findMany({ where: { skills: { some: { skillVersionId: ver.id } } }, select: { status: true, costUsd: true } });
      return { id: ver.id, runs: runs.length, errors: runs.filter((r) => r.status === "ERROR").length, avgCost: runs.length ? runs.reduce((s, r) => s + r.costUsd, 0) / runs.length : 0 };
    }),
  );
  const statOf = new Map(stats.map((s) => [s.id, s]));
  const clients = canWrite ? await prisma.client.findMany({ where: { ...clientScope(user.actor), status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  const draft = skill.versions.find((x) => x.status === "DRAFT");

  return (
    <>
      <Link href="/skills" className="text-sm text-slate-500 hover:underline">← Skills</Link>
      <div className="mb-2 mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{skill.name}</h1>
        <Badge tone="blue">v{shown.version}{shown.id === skill.activeVersionId ? " · ativa" : ` · ${STATUS[shown.status as keyof typeof STATUS]?.label ?? shown.status}`}</Badge>
        {skill.active ? <Badge tone="green">Ativa</Badge> : <Badge tone="red">Desativada</Badge>}
        {canWrite && (
          <form action={toggleSkillAction.bind(null, slug)} className="ml-auto">
            <ConfirmButton message={skill.active ? "Desativar esta Skill? O agente deixará de usá-la." : "Reativar esta Skill?"} className="btn-secondary">{skill.active ? "Desativar" : "Reativar"}</ConfirmButton>
          </form>
        )}
      </div>
      <p className="mb-6 max-w-3xl text-slate-600">{shown.description}</p>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Especialidade"><p className="text-sm text-slate-700">{shown.expertise}</p></Card>
          <Card title="Metodologia"><pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{shown.methodology}</pre></Card>
          <div className="grid gap-6 md:grid-cols-2">
            <Card title="Critérios de qualidade"><List items={shown.qualityCriteria} /></Card>
            <Card title="Restrições"><List items={shown.constraints} /></Card>
          </div>
          <Card title="Formato de saída"><code className="block whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs">{shown.outputFormat}</code></Card>
          <Card title="Exemplos"><pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{typeof shown.examples === "string" ? shown.examples : JSON.stringify(shown.examples, null, 2)}</pre></Card>

          {canWrite && clients.length > 0 && isInternalAiEnabled() && (
            <Card title="Testar resultados" description="Roda o mesmo pedido com a versão ativa e com a versão escolhida, com o contexto real do cliente.">
              <TestForm slug={slug} clients={clients} defaultVersionId={draft?.id ?? skill.activeVersion.id} versions={skill.versions.map((x) => ({ id: x.id, label: `v${x.version} · ${x.id === skill.activeVersionId ? "ativa" : STATUS[x.status as keyof typeof STATUS]?.label ?? x.status}` }))} />
            </Card>
          )}
          {canWrite && (
            <details className="card p-5">
              <summary className="cursor-pointer font-semibold">Editar instruções (cria uma nova versão)</summary>
              <div className="mt-4">
                <VersionForm
                  slug={slug}
                  defaults={{
                    description: shown.description, expertise: shown.expertise, methodology: shown.methodology, outputFormat: shown.outputFormat,
                    examples: typeof shown.examples === "string" ? shown.examples : JSON.stringify(shown.examples, null, 2),
                    qualityCriteria: shown.qualityCriteria, constraints: shown.constraints, validationRules: shown.validationRules,
                    allowedTools: shown.allowedTools, requiredContext: shown.requiredContext, defaultModelTier: shown.defaultModelTier,
                  }}
                />
              </div>
            </details>
          )}
        </div>
        <div className="space-y-6">
          <Card title="Versões e desempenho">
            <ul className="divide-y divide-slate-100 text-sm">
              {skill.versions.map((x) => {
                const st = statOf.get(x.id)!;
                const status = x.id === skill.activeVersionId ? STATUS.PUBLISHED : STATUS[x.status as keyof typeof STATUS] ?? STATUS.RETIRED;
                return (
                  <li key={x.id} className="space-y-1 py-2">
                    <div className="flex items-center gap-2">
                      <Link href={`/skills/${slug}?v=${x.version}`} className="font-medium hover:text-brand-700">v{x.version}</Link>
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <span className="ml-auto text-xs text-slate-500">{formatDate(x.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-600">{x.changeNote ?? "—"}</p>
                    <p className="text-xs text-slate-500">{st.runs} execuções · {st.errors} erros · custo médio {formatUsd(st.avgCost)}</p>
                    {canWrite && x.id !== skill.activeVersionId && (
                      <form action={publishVersionAction.bind(null, slug, x.id)}>
                        <ConfirmButton message={`Publicar a v${x.version}? Ela passa a ser usada em todas as execuções.`} className="text-xs font-medium text-brand-700 hover:underline">{x.status === "DRAFT" ? "Publicar" : "Voltar para esta versão"}</ConfirmButton>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card title="Contexto consultado"><List items={shown.requiredContext.map((c) => CONTEXT_LABEL[c] ?? c)} /></Card>
          <Card title="Ferramentas"><div className="flex flex-wrap gap-1.5">{shown.allowedTools.map((t) => <Badge key={t}>{t}</Badge>)}</div></Card>
          <Card title="Critérios de validação"><List items={shown.validationRules} /></Card>
        </div>
      </div>
    </>
  );
}
