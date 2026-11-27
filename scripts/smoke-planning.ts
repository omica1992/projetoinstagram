/**
 * Integração da etapa 3 (requer banco com seed). Uso: pnpm smoke:plan
 */
import { prisma } from "@mibia/db";
import type { ActorContext } from "@mibia/core";
import { DEFAULT_PLAN_CONFIG } from "@mibia/core/planning";
import { approvePlan, buildClientContext, generatePlan, planChat, readClientDocument, regenerateFields } from "@mibia/ai";
import { buildClientKey, getStorage } from "@mibia/storage";

process.env.AI_MODE = "mock";
const check = (c: unknown, m: string) => { if (!c) throw new Error("FALHOU: " + m); console.log("✓", m); };

async function main() {
  const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@mibia.local" } });
  const actor: ActorContext = { userId: admin.id, agencyId: admin.agencyId, role: admin.role, allowedClientIds: null };
  const client = await prisma.client.create({ data: { agencyId: admin.agencyId, name: "Smoke Planejamento", contractedPostsPerMonth: 10, profile: { create: { businessDescription: "Teste" } } } });
  try {
    const plan = await prisma.contentPlan.create({ data: { clientId: client.id, year: 2026, month: 12, config: { ...DEFAULT_PLAN_CONFIG, frequency: 10 } } });

    const r = await generatePlan(actor, plan.id);
    const after = await prisma.contentPlan.findUniqueOrThrow({ where: { id: plan.id }, include: { contents: true, calendarEvents: true } });
    check(after.status === "IN_REVIEW" && after.contents.length === 10, "plano gerado com 10 pautas e status Em revisão");
    check(after.contents.every((c) => c.status === "IDEA" && c.currentVersionId), "cada pauta tem versão 1 do corpo");
    check(after.calendarEvents.some((e) => e.title.includes("Natal")), "datas sazonais de dezembro gravadas (Natal)");
    const children = await prisma.aiRun.findMany({ where: { parentRunId: r.orchestrationRunId }, include: { skills: { include: { skillVersion: { include: { skill: true } } } } } });
    const tasks = children.map((c) => c.task).sort();
    check(JSON.stringify(tasks) === JSON.stringify(["PLAN_GENERATION", "REVIEW", "STRATEGY", "TREND_RESEARCH"]), `subagentes registrados como execuções filhas: ${tasks.join(", ")}`);
    const usedSkills = new Set(children.flatMap((c) => c.skills.map((s) => s.skillVersion.skill.slug)));
    check(["marketing-strategist", "funnel-strategist", "trend-researcher", "content-strategist", "content-reviewer"].every((s) => usedSkills.has(s)), "Skills acionadas automaticamente por subagente");

    const target = after.contents[0];
    const beforeTitle = target.title;
    await regenerateFields(actor, target.id, ["hook"], "mais curto");
    const regen = await prisma.content.findUniqueOrThrow({ where: { id: target.id }, include: { currentVersion: true, versions: true } });
    const body = regen.currentVersion!.body as Record<string, string>;
    check(regen.versions.length === 2 && body.hook.includes("regenerado") && regen.title === beforeTitle, "regenerar só o gancho cria nova versão e preserva o resto");

    const chat = await planChat(actor, plan.id, "Transforme um feed em carrossel");
    check(chat.applied.length === 1, `chat aplicou a operação pedida (${chat.applied[0]})`);
    const added = await planChat(actor, plan.id, "Gere mais ideias para o mês");
    const count = await prisma.content.count({ where: { planId: plan.id, status: "IDEA" } });
    check(added.applied.length === 1 && count === 11, "chat adicionou uma pauta nova");

    // Isolamento: chat não mexe em conteúdo de outro cliente mesmo se o modelo citar o id
    const outsider: ActorContext = { ...actor, agencyId: "outra" };
    let blocked = false;
    try { await planChat(outsider, plan.id, "oi"); } catch { blocked = true; }
    check(blocked, "outra agência não usa o chat deste planejamento");

    const ctx = await buildClientContext(actor, client.id, ["history"]);
    check(ctx.includes("Histórico de conteúdos"), "pautas entram no histórico usado pela IA nos próximos meses");

    const approved = await approvePlan(actor, plan.id);
    const inCopy = await prisma.content.count({ where: { planId: plan.id, status: "COPY" } });
    check(approved.sentToProduction === 11 && inCopy === 11, "aprovação envia as 11 pautas para a coluna Copy do Kanban");
    let editBlocked = false;
    try { await planChat(actor, plan.id, "mude tudo"); } catch { editBlocked = true; }
    check(editBlocked, "planejamento aprovado não aceita mais alterações pelo chat");

    // Leitura de documento
    const key = buildClientKey(client.id, "documents", "tabela.txt");
    await getStorage().put(key, Buffer.from("Pão francês custa R$ 1,20 a unidade.\nEntregamos em Pinheiros e Vila Madalena."), "text/plain");
    const doc = await prisma.clientDocument.create({ data: { clientId: client.id, title: "tabela.txt", fileKey: key, mimeType: "text/plain", sizeBytes: 80 } });
    await readClientDocument(actor, doc.id);
    const read = await prisma.clientDocument.findUniqueOrThrow({ where: { id: doc.id } });
    check(read.aiStatus === "DONE" && read.summary && read.keyFacts.length === 2, "documento lido: resumo e fatos-chave gravados");
    const docCtx = await buildClientContext(actor, client.id, ["documents"]);
    check(docCtx.includes("Fatos-chave") && docCtx.includes("R$ 1,20"), "fatos-chave do documento entram no contexto da IA");
    await getStorage().delete(key);
    console.log("\nTudo certo.");
  } finally {
    await prisma.aiRun.deleteMany({ where: { clientId: client.id } });
    await prisma.client.delete({ where: { id: client.id } });
  }
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); }).finally(() => prisma.$disconnect());
