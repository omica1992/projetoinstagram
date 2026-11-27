"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertCan, assertClientAccess } from "@mibia/core";
import { CONTEXT_BLOCKS, runStructuredTask } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";

const lines = (v: FormDataEntryValue | null) => String(v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

const versionSchema = z.object({
  description: z.string().trim().min(10, "Descreva a finalidade (mín. 10 caracteres)."),
  expertise: z.string().trim().min(10, "Descreva a especialidade."),
  methodology: z.string().trim().min(30, "A metodologia precisa de mais detalhes."),
  outputFormat: z.string().trim().min(5, "Informe o formato de saída."),
  examples: z.string().trim(),
  qualityCriteria: z.array(z.string()).min(1, "Inclua ao menos um critério de qualidade."),
  constraints: z.array(z.string()).min(1, "Inclua ao menos uma restrição."),
  validationRules: z.array(z.string()).min(1, "Inclua ao menos um critério de validação."),
  allowedTools: z.array(z.string()),
  requiredContext: z.array(z.enum(CONTEXT_BLOCKS)).min(1, "Escolha ao menos um bloco de contexto."),
  defaultModelTier: z.enum(["ADVANCED", "STANDARD", "FAST"]),
  changeNote: z.string().trim().min(3, "Diga o que mudou nesta versão."),
});

async function loadSkill(slug: string) {
  const user = await requireUser();
  const skill = await prisma.skill.findUnique({ where: { agencyId_slug: { agencyId: user.agencyId, slug } }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!skill) throw Object.assign(new Error("Skill não encontrada."), { name: "WorkflowError" });
  return { user, skill };
}

export async function createVersionAction(slug: string, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { user, skill } = await loadSkill(slug);
    assertCan(user.role, "skill.write");
    const data = versionSchema.parse({
      description: fd.get("description"), expertise: fd.get("expertise"), methodology: fd.get("methodology"), outputFormat: fd.get("outputFormat"),
      examples: fd.get("examples") ?? "", qualityCriteria: lines(fd.get("qualityCriteria")), constraints: lines(fd.get("constraints")),
      validationRules: lines(fd.get("validationRules")), allowedTools: lines(fd.get("allowedTools")), requiredContext: fd.getAll("requiredContext").map(String),
      defaultModelTier: fd.get("defaultModelTier"), changeNote: fd.get("changeNote"),
    });
    const version = await prisma.skillVersion.create({
      data: { skillId: skill.id, version: (skill.versions[0]?.version ?? 0) + 1, status: "DRAFT", createdById: user.id, ...data },
    });
    await audit(user, "skill.version.create", "SkillVersion", version.id, { slug, version: version.version, changeNote: data.changeNote });
    revalidatePath(`/skills/${slug}`);
    return { ok: true, message: `Versão ${version.version} criada como rascunho. Teste antes de publicar.` };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function publishVersionAction(slug: string, versionId: string) {
  const { user, skill } = await loadSkill(slug);
  assertCan(user.role, "skill.write");
  const version = skill.versions.find((v) => v.id === versionId);
  if (!version) return;
  await prisma.$transaction([
    prisma.skillVersion.updateMany({ where: { skillId: skill.id, status: "PUBLISHED" }, data: { status: "RETIRED" } }),
    prisma.skillVersion.update({ where: { id: version.id }, data: { status: "PUBLISHED" } }),
    prisma.skill.update({ where: { id: skill.id }, data: { activeVersionId: version.id } }),
  ]);
  await audit(user, "skill.version.publish", "SkillVersion", version.id, { slug, version: version.version });
  revalidatePath(`/skills/${slug}`);
  revalidatePath("/skills");
}

export async function toggleSkillAction(slug: string) {
  const { user, skill } = await loadSkill(slug);
  assertCan(user.role, "skill.write");
  await prisma.skill.update({ where: { id: skill.id }, data: { active: !skill.active } });
  await audit(user, skill.active ? "skill.deactivate" : "skill.activate", "Skill", skill.id, { slug });
  revalidatePath(`/skills/${slug}`);
  revalidatePath("/skills");
}

export interface SkillTestState extends ActionState {
  results?: { label: string; output: string; costUsd: number; mocked: boolean }[];
}

/** Roda o mesmo pedido com a versão ativa e com a versão escolhida, lado a lado. */
export async function testSkillAction(slug: string, _: SkillTestState, fd: FormData): Promise<SkillTestState> {
  try {
    const { user, skill } = await loadSkill(slug);
    assertCan(user.role, "skill.write");
    assertCan(user.role, "ai.use");
    const prompt = z.string().trim().min(5, "Escreva um pedido de teste.").parse(fd.get("prompt"));
    const clientId = String(fd.get("clientId") ?? "");
    const client = await prisma.client.findUnique({ where: { id: clientId } });
    assertClientAccess(user.actor, client);
    const candidate = skill.versions.find((v) => v.id === String(fd.get("versionId")));
    if (!candidate) return { error: "Escolha a versão a testar." };
    const targets = [
      ...(skill.activeVersionId && skill.activeVersionId !== candidate.id ? [{ label: `Ativa (v${skill.versions.find((v) => v.id === skill.activeVersionId)?.version})`, id: skill.activeVersionId }] : []),
      { label: `Testada (v${candidate.version})`, id: candidate.id },
    ];
    const schema = z.object({ result: z.string().describe("Resultado completo no formato de saída da Skill (JSON como texto, quando for o caso)") });
    const runs = await Promise.all(
      targets.map((t) =>
        runStructuredTask({
          actor: user.actor, clientId: client!.id, task: "SKILL_TEST", skillSlugs: [], skillVersionIds: [t.id], userPrompt: prompt, schema,
          mock: () => ({ result: `[simulado] ${skill.name} ${t.label} respondendo a: "${prompt}" para ${client!.name}.` }),
        }).then((r) => ({ label: t.label, output: r.data.result, costUsd: r.costUsd, mocked: r.mocked })),
      ),
    );
    return { ok: true, results: runs };
  } catch (e) {
    return toErrorState(e);
  }
}
