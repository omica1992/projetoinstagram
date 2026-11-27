/**
 * Verificação de integração (requer banco com seed):
 * - runStructuredTask em modo simulado registra AiRun, Skills usadas e auditoria
 * - o contexto do cliente inclui base de conhecimento e palavras proibidas
 * - acesso a cliente de outra agência é bloqueado
 * - rotina diária de alertas cria e resolve alertas
 * Uso: pnpm smoke
 */
import { z } from "zod";
import { prisma } from "@mibia/db";
import type { ActorContext } from "@mibia/core";
import { buildClientContext, runStructuredTask, tagImageAsset } from "@mibia/ai";
import { buildClientKey, getStorage } from "@mibia/storage";
import { runDailyAlerts } from "../apps/worker/src/jobs/daily-alerts";

process.env.AI_MOCK = "true";

function check(cond: unknown, msg: string) {
  if (!cond) throw new Error("FALHOU: " + msg);
  console.log("✓", msg);
}

async function main() {
  const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@mibia.local" } });
  const client = await prisma.client.findFirstOrThrow({ where: { agencyId: admin.agencyId, name: { contains: "Padaria" } } });
  const actor: ActorContext = { userId: admin.id, agencyId: admin.agencyId, role: admin.role, allowedClientIds: null };

  const ctx = await buildClientContext(actor, client.id, ["profile", "brand", "preferences", "history"]);
  check(ctx.includes("fermentação natural") && ctx.includes("PROIBIDAS") && ctx.includes("gourmet"), "contexto inclui base de conhecimento e palavras proibidas");
  check(ctx.includes("#C8902E"), "contexto inclui a paleta da identidade visual");

  const outsider: ActorContext = { ...actor, agencyId: "outra-agencia" };
  let blocked = false;
  try { await buildClientContext(outsider, client.id, ["profile"]); } catch { blocked = true; }
  check(blocked, "ator de outra agência não acessa o contexto do cliente");

  const schema = z.object({ headline: z.string(), caption: z.string(), cta: z.string(), hashtags: z.array(z.string()) });
  const result = await runStructuredTask({
    actor, clientId: client.id, task: "COPY_GENERATION", skillSlugs: ["copywriter", "social-media-editor"],
    userPrompt: "Crie a copy do combo café da manhã.",
    schema,
    mock: () => ({ headline: "Seu café da manhã fresquinho", caption: "Combo até 10h.", cta: "Passe aqui", hashtags: ["#padaria"] }),
  });
  check(result.mocked && result.data.headline.length > 0, "tarefa de IA simulada retorna dados validados pelo schema");
  check(result.model === "claude-sonnet-5-5", "modelo escolhido pela rota da tarefa (COPY_GENERATION → Sonnet 5.5)");
  const run = await prisma.aiRun.findUniqueOrThrow({ where: { id: result.runId }, include: { skills: { include: { skillVersion: { include: { skill: true } } } } } });
  check(run.skills.map((s) => s.skillVersion.skill.slug).sort().join(",") === "copywriter,social-media-editor", "execução registra as Skills usadas");
  const auditRow = await prisma.auditLog.findFirst({ where: { entity: "AiRun", entityId: run.id, action: "ai.command" } });
  check(auditRow, "comando enviado à IA ficou na auditoria");

  // Orçamento: limite 0 bloqueia
  const budget = await prisma.aiBudget.create({ data: { agencyId: actor.agencyId, clientId: client.id, monthlyUsd: 0 } });
  let budgetBlocked = false;
  try { await runStructuredTask({ actor, clientId: client.id, task: "COPY_GENERATION", skillSlugs: [], userPrompt: "x", schema, mock: () => ({ headline: "", caption: "", cta: "", hashtags: [] }) }); }
  catch (e) { budgetBlocked = e instanceof Error && e.name === "BudgetExceededError"; }
  await prisma.aiBudget.delete({ where: { id: budget.id } });
  check(budgetBlocked, "orçamento mensal atingido bloqueia novas chamadas");

  // Rotina de alertas
  const first = await runDailyAlerts(actor.agencyId);
  const open = await prisma.alert.count({ where: { agencyId: actor.agencyId, resolvedAt: null } });
  check(open > 0, `rotina diária criou alertas (${first.created} novos, ${open} abertos)`);
  const second = await runDailyAlerts(actor.agencyId);
  check(second.created === 0, "rodar de novo não duplica alertas");

  // Banco de imagens: análise por IA grava descrição e tags
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const key = buildClientKey(client.id, "images", "vitrine de paes.png");
  await getStorage().put(key, png, "image/png");
  const asset = await prisma.asset.create({ data: { clientId: client.id, kind: "IMAGE", title: "vitrine de paes", fileKey: key, mimeType: "image/png", sizeBytes: png.length } });
  await tagImageAsset(actor, asset.id);
  const tagged = await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } });
  check(tagged.aiStatus === "DONE" && tagged.aiTags.includes("vitrine") && tagged.aiDescription, "imagem analisada: descrição e tags gravadas");
  const ctxAssets = await buildClientContext(actor, client.id, ["assets"]);
  check(ctxAssets.includes(asset.id) && ctxAssets.includes("vitrine"), "banco de imagens entra no contexto da IA com id e tags");
  let crossBlocked = false;
  try { await tagImageAsset(outsider, asset.id); } catch { crossBlocked = true; }
  check(crossBlocked, "análise de imagem respeita o isolamento do cliente");
  await prisma.asset.delete({ where: { id: asset.id } });
  await getStorage().delete(key);

  // Limpeza do que este teste criou
  await prisma.aiRun.delete({ where: { id: run.id } });
  console.log("\nTudo certo.");
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); }).finally(() => prisma.$disconnect());
