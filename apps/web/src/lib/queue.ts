import "server-only";
import { Queue } from "bullmq";
import { QUEUES, type AiJob } from "@mibia/core";
import { isInternalAiEnabled } from "@mibia/ai";

let aiQueue: Queue | null = null;

function connection() {
  const url = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
  return { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, maxRetriesPerRequest: 1, enableOfflineQueue: false };
}

/**
 * Envia uma tarefa de IA para o worker. Se a fila estiver fora do ar, não derruba a ação do usuário
 * (regra 10): devolve false e o item fica pendente para reprocessar depois.
 */
export async function enqueueAiJob(job: AiJob): Promise<boolean> {
  // IA interna desligada: a tarefa fica pendente para o Claude fazer pelo conector
  if (process.env.AI_QUEUE_ENABLED === "false" || !isInternalAiEnabled()) return false;
  try {
    aiQueue ??= new Queue(QUEUES.ai, { connection: connection() });
    // Planejamento usa modelo avançado: não repete sozinho para não gastar duas vezes
    await aiQueue.add(job.name, job.data, {
      attempts: job.name === "PLAN_GENERATION" ? 1 : 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    });
    return true;
  } catch (e) {
    console.error("[fila] não foi possível enfileirar tarefa de IA:", e instanceof Error ? e.message : e);
    return false;
  }
}
