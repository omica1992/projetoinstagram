import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { prisma, type SkillVersion } from "@mibia/db";
import { assertCan, costUsd, MODEL_TIERS, type ActorContext, type ModelTier } from "@mibia/core";
import { buildClientContext } from "./context";
import { renderSkillInstructions, type ContextBlock } from "./skills";

/**
 * Camada de execução de tarefas de IA.
 * - Seleciona modelo pela tabela "tarefa → modelo" (ou pelo nível padrão da Skill).
 * - Carrega as Skills ativas do banco e o contexto do cliente.
 * - Monta o prompt em ordem estável (instruções gerais → Skills → cliente → pedido) para cache.
 * - Valida a saída com schema (structured outputs) e registra AiRun + auditoria + custo.
 * Com AI_MOCK=true (ou sem chave), devolve a resposta simulada e registra a execução como mocked.
 */

export const GENERAL_INSTRUCTIONS = `Você é o agente de marketing da Mibia Digital, uma agência que administra o marketing de vários clientes.
Regras permanentes:
- Responda sempre em português do Brasil.
- Use SOMENTE as informações do cliente fornecidas no contexto. Nunca invente dados, números, preços, depoimentos ou ofertas.
- Respeite rigorosamente as palavras e abordagens proibidas e as preferências aprendidas do cliente.
- Consulte o histórico para não repetir temas e ganchos recentes.
- Siga a metodologia, os critérios de qualidade, as restrições e o formato de saída de cada Skill carregada.
- Se faltar informação essencial, diga o que falta em vez de supor.`;

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export class AiRefusalError extends Error {
  constructor(message = "A IA recusou esta solicitação. Reformule o pedido.") {
    super(message);
    this.name = "AiRefusalError";
  }
}

export interface StructuredTaskRequest<T> {
  actor: ActorContext;
  clientId?: string;
  /** Identificador da tarefa (ex.: PLAN_GENERATION) — usado no roteamento de modelo e nos relatórios. */
  task: string;
  skillSlugs: string[];
  userPrompt: string;
  /** Imagens ou documentos enviados junto com o pedido (Vision / PDF). Vêm antes do texto. */
  attachments?: Anthropic.ContentBlockParam[];
  schema: z.ZodType<T>;
  /** Resposta simulada usada em modo de desenvolvimento sem chave. */
  mock: () => T;
  parentRunId?: string;
  maxTokens?: number;
  /** Usa estas versões específicas (ex.: rascunho em teste) em vez das versões ativas. */
  skillVersionIds?: string[];
}

export interface StructuredTaskResult<T> {
  data: T;
  runId: string;
  model: string;
  mocked: boolean;
  costUsd: number;
}

let anthropic: Anthropic | null = null;
function getClient(): Anthropic {
  anthropic ??= new Anthropic();
  return anthropic;
}

/**
 * Modo da IA interna:
 * - "api": a plataforma chama a Claude API (precisa de ANTHROPIC_API_KEY, custo por uso)
 * - "mock": respostas simuladas (desenvolvimento e testes)
 * - "off": a IA interna fica desligada; o trabalho de IA é feito pelo Claude (claude.ai / Desktop) via conector MCP
 */
export type AiMode = "api" | "mock" | "off";
export function aiMode(): AiMode {
  const m = process.env.AI_MODE;
  if (m === "api" || m === "mock" || m === "off") return m;
  return process.env.AI_MOCK === "true" || !process.env.ANTHROPIC_API_KEY ? "mock" : "api";
}
export function isMockMode(): boolean {
  return aiMode() !== "api";
}
export function isInternalAiEnabled(): boolean {
  return aiMode() !== "off";
}

export class AiDisabledError extends Error {
  constructor() {
    super("A IA interna está desligada. Peça esta tarefa ao Claude pelo conector da Mibia.");
    this.name = "AiDisabledError";
  }
}

/** Pausa artificial no modo simulado (deixa as telas de "gerando…" testáveis). */
async function mockDelay() {
  const ms = Number(process.env.AI_MOCK_DELAY_MS ?? 0);
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

async function resolveModel(agencyId: string, task: string, fallbackTier: ModelTier) {
  const route = await prisma.modelRoute.findUnique({ where: { agencyId_task: { agencyId, task } } });
  return {
    model: route?.model ?? MODEL_TIERS[fallbackTier],
    effort: (route?.effort ?? "medium") as "low" | "medium" | "high" | "xhigh" | "max",
  };
}

/** Bloqueia antes de gastar se o orçamento mensal (cliente ou agência) já foi atingido. */
export async function assertWithinBudget(agencyId: string, clientId?: string) {
  const budgets = await prisma.aiBudget.findMany({
    where: { agencyId, hardLimit: true, OR: [{ clientId: null }, ...(clientId ? [{ clientId }] : [])] },
  });
  if (!budgets.length) return;
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  for (const b of budgets) {
    const spent = await prisma.aiRun.aggregate({
      _sum: { costUsd: true },
      where: { agencyId, createdAt: { gte: monthStart }, ...(b.clientId ? { clientId: b.clientId } : {}) },
    });
    if ((spent._sum.costUsd ?? 0) >= b.monthlyUsd) {
      throw new BudgetExceededError(
        b.clientId
          ? "O orçamento mensal de IA deste cliente foi atingido."
          : "O orçamento mensal de IA da agência foi atingido.",
      );
    }
  }
}

export async function runStructuredTask<T>(req: StructuredTaskRequest<T>): Promise<StructuredTaskResult<T>> {
  const { actor } = req;
  if (aiMode() === "off") throw new AiDisabledError();
  assertCan(actor.role, "ai.use");
  await assertWithinBudget(actor.agencyId, req.clientId);

  let versions: { skill: { name: string; slug: string }; version: SkillVersion }[];
  if (req.skillVersionIds?.length) {
    const rows = await prisma.skillVersion.findMany({
      where: { id: { in: req.skillVersionIds }, skill: { agencyId: actor.agencyId } },
      include: { skill: true },
    });
    versions = rows.sort((a, b) => a.skill.slug.localeCompare(b.skill.slug)).map((v) => ({ skill: v.skill, version: v }));
  } else {
    const skills = await prisma.skill.findMany({
      where: { agencyId: actor.agencyId, slug: { in: req.skillSlugs }, active: true },
      include: { activeVersion: true },
      orderBy: { slug: "asc" }, // ordem fixa → prefixo de prompt estável
    });
    versions = skills.flatMap((s) => (s.activeVersion ? [{ skill: s, version: s.activeVersion }] : []));
  }
  const firstTier = (versions[0]?.version.defaultModelTier ?? "STANDARD") as ModelTier;
  const { model, effort } = await resolveModel(actor.agencyId, req.task, firstTier);

  const contextBlocks = Array.from(
    new Set(versions.flatMap((v) => v.version.requiredContext)),
  ).sort() as ContextBlock[];

  const clientContext = req.clientId
    ? await buildClientContext(actor, req.clientId, contextBlocks)
    : "";

  const skillText = versions
    .map((v) =>
      renderSkillInstructions({
        name: v.skill.name,
        description: v.version.description,
        expertise: v.version.expertise,
        methodology: v.version.methodology,
        qualityCriteria: v.version.qualityCriteria,
        constraints: v.version.constraints,
        outputFormat: v.version.outputFormat,
        examples: typeof v.version.examples === "string" ? v.version.examples : "",
      }),
    )
    .join("\n\n");

  const started = Date.now();
  const mocked = isMockMode();
  let data: T;
  let usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let status = "SUCCESS";
  let error: string | undefined;

  try {
    if (mocked) {
      await mockDelay();
      data = req.schema.parse(req.mock());
    } else {
      const system: Anthropic.TextBlockParam[] = [
        { type: "text", text: GENERAL_INSTRUCTIONS },
        ...(skillText ? [{ type: "text" as const, text: skillText }] : []),
        ...(clientContext ? [{ type: "text" as const, text: clientContext }] : []),
      ];
      // Breakpoint de cache no último bloco estável (contexto do cliente)
      system[system.length - 1] = { ...system[system.length - 1], cache_control: { type: "ephemeral" } };

      const response = await getClient().messages.parse({
        model,
        max_tokens: req.maxTokens ?? 16000,
        system,
        messages: [
          {
            role: "user",
            content: req.attachments?.length
              ? [...req.attachments, { type: "text", text: req.userPrompt }]
              : req.userPrompt,
          },
        ],
        output_config: { effort, format: zodOutputFormat(req.schema) },
      });

      usage = {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      };
      if (response.stop_reason === "refusal") throw new AiRefusalError();
      if (response.stop_reason === "max_tokens") throw new Error("A resposta da IA foi cortada (limite de tokens).");
      if (response.parsed_output == null) throw new Error("A IA não retornou dados no formato esperado.");
      data = response.parsed_output as T;
    }
  } catch (e) {
    status = "ERROR";
    error = e instanceof Error ? e.message : String(e);
    await recordRun();
    throw e;
  }

  const runId = await recordRun();
  return { data, runId, model, mocked, costUsd: costUsd(model, usage) };

  async function recordRun(): Promise<string> {
    const run = await prisma.aiRun.create({
      data: {
        agencyId: actor.agencyId,
        clientId: req.clientId,
        userId: actor.userId,
        task: req.task,
        model,
        status,
        prompt: req.userPrompt.slice(0, 20_000),
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        costUsd: costUsd(model, usage),
        durationMs: Date.now() - started,
        mocked,
        error,
        parentRunId: req.parentRunId,
        skills: { create: versions.map((v) => ({ skillVersionId: v.version.id })) },
      },
    });
    await prisma.auditLog.create({
      data: {
        agencyId: actor.agencyId,
        userId: actor.userId,
        clientId: req.clientId,
        action: "ai.command",
        entity: "AiRun",
        entityId: run.id,
        data: { task: req.task, skills: req.skillSlugs, status },
      },
    });
    return run.id;
  }
}
