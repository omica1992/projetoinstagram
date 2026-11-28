export const FORMATS = ["FEED", "CAROUSEL", "REELS", "STORIES", "PHOTO"] as const;
export const FUNNEL_STAGES = ["TOP", "MIDDLE", "BOTTOM"] as const;
export const OBJECTIVES = ["ALCANCE", "AUTORIDADE", "ENGAJAMENTO", "CONVERSAO"] as const;
export const CONTENT_TYPES = ["EDUCATIVO", "INSTITUCIONAL", "COMERCIAL", "AUTORIDADE", "RELACIONAMENTO"] as const;

export const FORMAT_LABELS: Record<(typeof FORMATS)[number], string> = {
  FEED: "Feed", CAROUSEL: "Carrossel", REELS: "Reels", STORIES: "Stories", PHOTO: "Foto",
};
export const FUNNEL_LABELS: Record<(typeof FUNNEL_STAGES)[number], string> = { TOP: "Topo", MIDDLE: "Meio", BOTTOM: "Fundo" };
export const OBJECTIVE_LABELS: Record<(typeof OBJECTIVES)[number], string> = {
  ALCANCE: "Alcance", AUTORIDADE: "Autoridade", ENGAJAMENTO: "Engajamento", CONVERSAO: "Conversão",
};
export const CONTENT_TYPE_LABELS: Record<(typeof CONTENT_TYPES)[number], string> = {
  EDUCATIVO: "Educativo", INSTITUCIONAL: "Institucional", COMERCIAL: "Comercial", AUTORIDADE: "Autoridade", RELACIONAMENTO: "Relacionamento",
};
export const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const MONTH_LABELS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Configuração do planejamento — seção 5.2 (validada por planConfigSchema em ./planning). */
export interface PlanConfig {
  frequency: number;
  formats: (typeof FORMATS)[number][];
  funnel: { top: number; middle: number; bottom: number };
  objectives: (typeof OBJECTIVES)[number][];
  weekdays: number[];
  /** Quantidade por formato (opcional). Formato sem número = o Claude decide quantos. */
  formatCounts?: Partial<Record<(typeof FORMATS)[number], number>>;
  /** Os dias da semana são a base, mas o Claude pode mover pautas para datas sazonais, comemorativas ou específicas. */
  flexibleDates?: boolean;
  audience?: string;
  themes?: string;
  campaigns?: string;
  toneOfVoice?: string;
  cta?: string;
  restrictions?: string;
  notes?: string;
}

export const DEFAULT_PLAN_CONFIG: PlanConfig = {
  frequency: 12,
  formats: ["FEED", "CAROUSEL", "REELS"],
  funnel: { top: 50, middle: 30, bottom: 20 },
  objectives: ["ALCANCE", "ENGAJAMENTO"],
  weekdays: [1, 3, 5],
  flexibleDates: true,
};

/** Validação leve (sem dependências) com as mesmas regras do planConfigSchema. */
export function checkPlanConfig(c: PlanConfig): string | null {
  if (!Number.isInteger(c.frequency) || c.frequency < 1) return "Mínimo 1 publicação.";
  if (c.frequency > 60) return "Máximo 60 publicações no mês.";
  if (!c.formats.length) return "Escolha ao menos um formato.";
  if (!c.objectives.length) return "Escolha ao menos um objetivo.";
  if (!c.weekdays.length) return "Escolha ao menos um dia da semana.";
  if (c.funnel.top + c.funnel.middle + c.funnel.bottom !== 100) return "A distribuição do funil precisa somar 100%.";
  const counts = definedCounts(c);
  if (Object.values(counts).some((n) => !Number.isInteger(n) || n < 0)) return "As quantidades por formato precisam ser números inteiros.";
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  const allSet = c.formats.every((f) => counts[f] !== undefined);
  if (allSet && sum !== c.frequency) return `As quantidades por formato somam ${sum}, mas o mês tem ${c.frequency} publicações.`;
  if (!allSet && sum > c.frequency) return `As quantidades por formato (${sum}) passam do total de publicações (${c.frequency}).`;
  return null;
}

/** Quantidades preenchidas, só dos formatos escolhidos. */
export function definedCounts(c: PlanConfig): Partial<Record<(typeof FORMATS)[number], number>> {
  const out: Partial<Record<(typeof FORMATS)[number], number>> = {};
  for (const f of c.formats) {
    const n = c.formatCounts?.[f];
    if (n !== undefined && n !== null && !Number.isNaN(n)) out[f] = n;
  }
  return out;
}

/** Regra "1 publicação por dia": a frequência não pode passar dos dias disponíveis no mês. */
export function checkDays(c: PlanConfig, year: number, month: number): string | null {
  const days = eligibleDates(year, month, c.weekdays).length;
  if (c.frequency > days) {
    return `Com os dias da semana escolhidos, o mês tem ${days} dias de publicação, mas foram pedidas ${c.frequency} (máximo 1 por dia). Marque mais dias ou reduza a quantidade.`;
  }
  return null;
}

type Dated = { date: string; format: (typeof FORMATS)[number] };

/**
 * Garante no máximo 1 publicação por dia, nos dias escolhidos.
 * Mantém a data sugerida quando ela é válida e livre; as repetidas ou inválidas vão para o dia livre mais próximo.
 */
export function assignUniqueDates<T extends Dated>(items: T[], c: PlanConfig, year: number, month: number, specialDates?: string[]): T[] {
  let pool = eligibleDates(year, month, c.weekdays);
  if (pool.length < items.length) {
    // Dias escolhidos insuficientes: completa com outros dias do mês, ainda 1 por dia
    const extra = eligibleDates(year, month, [0, 1, 2, 3, 4, 5, 6]).filter((d) => !pool.includes(d));
    pool = [...pool, ...extra].sort();
  }
  // Datas flexíveis: a data pode cair fora dos dias escolhidos — na geração, só em datas especiais do mês
  // (comemorativas, sazonais, específicas); numa edição feita pela pessoa, em qualquer dia. Sempre 1 por dia.
  const keep = c.flexibleDates ? [...pool, ...(specialDates ?? eligibleDates(year, month, [0, 1, 2, 3, 4, 5, 6]))] : pool;
  const used = new Set<string>();
  const out = items.map((it) => ({ ...it }));
  const pending: number[] = [];
  out.forEach((it, i) => {
    if (keep.includes(it.date) && !used.has(it.date)) used.add(it.date);
    else pending.push(i);
  });
  const toTime = (d: string) => Date.parse(d + "T00:00:00Z");
  for (const i of pending) {
    const free = pool.filter((d) => !used.has(d));
    if (!free.length) break;
    const wanted = isDateInMonth(out[i].date, year, month) ? toTime(out[i].date) : toTime(free[0]);
    const best = free.reduce((a, b) => (Math.abs(toTime(b) - wanted) < Math.abs(toTime(a) - wanted) ? b : a));
    out[i].date = best;
    used.add(best);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Faz as quantidades por formato baterem com o pedido. Pautas em excesso num formato passam para
 * um formato que ainda precisa de mais (primeiro os com quantidade definida, depois os livres).
 */
export function enforceFormatCounts<T extends Dated>(items: T[], c: PlanConfig): T[] {
  const counts = definedCounts(c);
  if (!Object.keys(counts).length) return items;
  const out = items.map((it) => ({ ...it }));
  const have = (f: string) => out.filter((it) => it.format === f).length;
  const free = c.formats.filter((f) => counts[f] === undefined);
  for (const [f, target] of Object.entries(counts) as [Dated["format"], number][]) {
    while (have(f) > target) {
      const idx = out.map((it, i) => (it.format === f ? i : -1)).filter((i) => i >= 0).pop()!;
      const needy = (Object.entries(counts) as [Dated["format"], number][]).find(([g, t]) => have(g) < t)?.[0] ?? free[0];
      if (!needy) break;
      out[idx].format = needy;
    }
  }
  for (const [f, target] of Object.entries(counts) as [Dated["format"], number][]) {
    while (have(f) < target) {
      const donor = out.findIndex((it) => counts[it.format] === undefined || have(it.format) > (counts[it.format] ?? 0));
      if (donor < 0) break;
      out[donor].format = f;
    }
  }
  return out;
}

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Datas ISO (YYYY-MM-DD) do mês que caem nos dias da semana escolhidos. */
export function eligibleDates(year: number, month: number, weekdays: number[]): string[] {
  const out: string[] = [];
  for (let d = 1; d <= daysInMonth(year, month); d++) {
    const date = new Date(Date.UTC(year, month - 1, d));
    if (weekdays.includes(date.getUTCDay())) out.push(date.toISOString().slice(0, 10));
  }
  return out;
}

/** Distribui N publicações de forma uniforme pelos dias permitidos do mês. */
export function distributeDates(year: number, month: number, count: number, weekdays: number[]): string[] {
  let pool = eligibleDates(year, month, weekdays);
  if (pool.length === 0) pool = eligibleDates(year, month, [0, 1, 2, 3, 4, 5, 6]);
  if (count <= pool.length) {
    const step = pool.length / count;
    return Array.from({ length: count }, (_, i) => pool[Math.floor(i * step)]);
  }
  // Mais publicações que dias: repete dias em ordem
  return Array.from({ length: count }, (_, i) => pool[Math.floor((i * pool.length) / count)]);
}

/** Converte a distribuição percentual do funil em quantidades que somam N. */
export function funnelCounts(total: number, funnel: { top: number; middle: number; bottom: number }) {
  const top = Math.round((total * funnel.top) / 100);
  const middle = Math.round((total * funnel.middle) / 100);
  return { TOP: top, MIDDLE: middle, BOTTOM: Math.max(0, total - top - middle) };
}

export function isDateInMonth(iso: string, year: number, month: number) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso.startsWith(`${year}-${String(month).padStart(2, "0")}-`) &&
    Number(iso.slice(8)) >= 1 && Number(iso.slice(8)) <= daysInMonth(year, month);
}
