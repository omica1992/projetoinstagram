/**
 * Tabela de preços da Claude API (US$ por milhão de tokens).
 * Valores de nov/2026; podem ser sobrescritos pela tabela de preços nas Configurações de IA.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/** Níveis de modelo da seção 11.4. */
export const MODEL_TIERS = {
  ADVANCED: "claude-opus-5-5",
  STANDARD: "claude-sonnet-5-5",
  FAST: "claude-haiku-5-5",
} as const;

export type ModelTier = keyof typeof MODEL_TIERS;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export function costUsd(model: string, usage: TokenUsage, batch = false): number {
  const p = MODEL_PRICES[model];
  if (!p) return 0;
  const raw =
    (usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      (usage.cacheReadTokens ?? 0) * p.cacheRead +
      (usage.cacheWriteTokens ?? 0) * p.cacheWrite) /
    1_000_000;
  return batch ? raw / 2 : raw;
}
