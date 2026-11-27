import Link from "next/link";
import { prisma } from "@mibia/db";
import { requireUser } from "@/lib/auth";
import { Badge, PageHeader } from "@/components/ui";

export const metadata = { title: "Skills e agentes" };

const GROUPS = [
  { key: "STRATEGY", label: "Estratégia e planejamento" },
  { key: "CREATION", label: "Criação de conteúdo" },
  { key: "VISUAL", label: "Produção visual e audiovisual" },
  { key: "QUALITY", label: "Qualidade e performance" },
] as const;

const TIER = { ADVANCED: "Avançado", STANDARD: "Intermediário", FAST: "Rápido" } as Record<string, string>;

export default async function SkillsPage() {
  const user = await requireUser("skill.read");
  const skills = await prisma.skill.findMany({
    where: { agencyId: user.agencyId },
    include: { activeVersion: true, _count: { select: { versions: true } } },
    orderBy: { name: "asc" },
  });
  const runs = await prisma.aiRunSkill.groupBy({ by: ["skillVersionId"], _count: true });
  const runCount = new Map(runs.map((r) => [r.skillVersionId, r._count]));

  return (
    <>
      <PageHeader title="Skills e agentes" description="Instruções especializadas que o agente principal combina conforme a tarefa. Cada edição gera uma nova versão." />
      <div className="space-y-8">
        {GROUPS.map((g) => (
          <section key={g.key}>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{g.label}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {skills.filter((s) => s.group === g.key).map((s) => (
                <Link key={s.id} href={`/skills/${s.slug}`} className="card block p-4 hover:border-brand-500">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold">{s.name}</p>
                    {s.active ? <Badge tone="green">Ativa</Badge> : <Badge>Inativa</Badge>}
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-500">{s.activeVersion?.description}</p>
                  <p className="mt-3 text-xs text-slate-500">
                    v{s.activeVersion?.version ?? "—"} · modelo {TIER[s.activeVersion?.defaultModelTier ?? "STANDARD"]} · {s.activeVersion ? runCount.get(s.activeVersion.id) ?? 0 : 0} execuções
                  </p>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
