/**
 * Worker de rotinas e jobs assíncronos (seções 16 e 19).
 * - Fila "automations": rotinas agendadas por agência (cron vindo da tabela Automation).
 * - Próximas etapas adicionam filas de lote de IA, render de design, vídeo e publicação.
 * Falhas de um job não derrubam os demais (regra 10): cada job tem retentativas próprias.
 */
import { Queue, Worker, type ConnectionOptions } from "bullmq";
import { prisma } from "@mibia/db";
import { actorForUser, QUEUES, type AiJob } from "@mibia/core";
import { generatePlan, readClientDocument, tagImageAsset } from "@mibia/ai";
import { runDailyAlerts } from "./jobs/daily-alerts";

const redisUrl = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
const connection: ConnectionOptions = {
  host: redisUrl.hostname,
  port: Number(redisUrl.port || 6379),
  password: redisUrl.password || undefined,
};

const QUEUE = QUEUES.automations;
const queue = new Queue(QUEUE, { connection });

async function syncSchedules() {
  const automations = await prisma.automation.findMany({ where: { enabled: true } });
  for (const a of automations) {
    await queue.upsertJobScheduler(
      `${a.agencyId}:${a.kind}`,
      { pattern: a.cron, tz: "America/Sao_Paulo" },
      { name: a.kind, data: { agencyId: a.agencyId, automationId: a.id }, opts: { attempts: 3, backoff: { type: "exponential", delay: 60_000 } } },
    );
  }
  console.log(`[worker] ${automations.length} rotina(s) agendada(s).`);
}

const worker = new Worker(
  QUEUE,
  async (job) => {
    const { agencyId, automationId } = job.data as { agencyId: string; automationId?: string };
    switch (job.name) {
      case "DAILY_ALERTS": {
        const result = await runDailyAlerts(agencyId);
        console.log(`[worker] DAILY_ALERTS ${agencyId}: ${result.created} novo(s), ${result.resolved} resolvido(s).`);
        break;
      }
      default:
        // WEEKLY_TRENDS e MONTHLY_REPORT entram nas fases 3 e 4
        console.log(`[worker] rotina ${job.name} ainda não implementada; ignorada.`);
    }
    if (automationId) await prisma.automation.update({ where: { id: automationId }, data: { lastRunAt: new Date() } });
  },
  { connection, concurrency: 4 },
);

worker.on("failed", (job, err) => console.error(`[worker] job ${job?.name} falhou:`, err.message));

// Tarefas de IA em segundo plano (concorrência limitada para respeitar limites da API)
const aiWorker = new Worker(
  QUEUES.ai,
  async (job) => {
    const { name, data } = job as unknown as AiJob;
    switch (name) {
      case "IMAGE_TAGGING": {
        const actor = await actorForUser(data.userId);
        const result = await tagImageAsset(actor, data.assetId);
        return result;
      }
      case "DOCUMENT_READING": {
        const actor = await actorForUser(data.userId);
        return readClientDocument(actor, data.documentId);
      }
      case "PLAN_GENERATION": {
        const actor = await actorForUser(data.userId);
        return generatePlan(actor, data.planId);
      }
      default:
        throw new Error(`Tarefa de IA desconhecida: ${name}`);
    }
  },
  { connection, concurrency: Number(process.env.AI_CONCURRENCY ?? 3) },
);
aiWorker.on("failed", (job, err) => console.error(`[worker] IA ${job?.name} falhou (tentativa ${job?.attemptsMade}):`, err.message));

syncSchedules()
  .then(() => console.log("[worker] aguardando jobs…"))
  .catch((e) => {
    console.error("[worker] falha ao agendar rotinas:", e);
    process.exit(1);
  });

async function shutdown() {
  await worker.close();
  await aiWorker.close();
  await queue.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
