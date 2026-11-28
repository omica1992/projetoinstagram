import type { Content, Copy } from "./model";
import { artTextSpec, artTextsFor } from "./design-copy";

/**
 * Canva pelo conector do claude.ai (capacidade `mcp`), com a conta Canva de quem está usando.
 * Cada cliente fica ligado a um Kit de Marca do Canva; "Criar no Canva" gera o post com o kit
 * e o texto exato da copy, e o link de edição fica guardado no post.
 */
export type McpApi = ClaudeCapabilityMap["mcp"];
export const CANVA = "Canva";

export interface BrandKit { id: string; name: string; thumbnail?: { url: string } }
export interface CanvaDesign { id: string; url: string; edit_url?: string }

const payload = <T,>(r: { payload?: unknown }): T => {
  const p = r?.payload as unknown;
  if (typeof p === "string") { try { return JSON.parse(p) as T; } catch { return {} as T; } }
  return (p ?? {}) as T;
};

export async function listBrandKits(mcp: McpApi): Promise<BrandKit[]> {
  const all: BrandKit[] = [];
  let continuation: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await mcp.callTool(CANVA, "list-brand-kits", { limit: 50, ...(continuation ? { continuation } : {}), user_intent: "Ligar clientes do Social Mibia aos kits de marca do Canva" }, { cache: { staleTime: 300_000, gcTime: 600_000 } });
    const p = payload<{ items?: BrandKit[]; continuation?: string }>(r);
    all.push(...(p.items ?? []));
    if (!p.continuation) break;
    continuation = p.continuation;
  }
  return all;
}

const FORMAT_NAME: Record<Content["format"], string> = {
  FEED: "Instagram Post (Portrait)", PHOTO: "Instagram Post (Portrait)", CAROUSEL: "Instagram Post (Portrait)",
  REELS: "Instagram Reel", STORIES: "Instagram Story",
};

/** Briefing para o Canva: o texto de cada página é obrigatório e literal. */
export function canvaBrief(c: Content, copy: Copy, clientName: string, pieces: number, note = ""): string {
  const spec = artTextsFor(c.format, copy, pieces);
  const b = c.body ?? {};
  const kind = c.format === "CAROUSEL" ? `carrossel do Instagram com ${pieces} páginas (uma por slide, na ordem)` : c.format === "STORIES" ? `sequência de ${pieces} stories` : c.format === "REELS" ? "capa de Reels" : "post do Instagram";
  return [
    `${kind} para ${clientName}: "${c.title}".`,
    `TEXTO DA ARTE — use exatamente estas palavras, sem reescrever, resumir ou acrescentar frases:`,
    artTextSpec(spec).replace(/Peça/g, "Página"),
    b.hook || b.centralMessage || b.approach ? `Briefing: ${[b.hook && `gancho: ${b.hook}`, b.centralMessage && `mensagem central: ${b.centralMessage}`, b.approach && `abordagem: ${b.approach}`].filter(Boolean).join("; ")}.` : "",
    copy.slides?.some((s) => s.visual) ? `Indicação visual por slide: ${copy.slides!.map((s, i) => s.visual ? `${i + 1}) ${s.visual}` : "").filter(Boolean).join(" ")}` : "",
    `Direção de arte: peça com conceito criativo e acabamento de agência, não template. Explore fotografia com recorte ou sobreposição, ícones consistentes, grafismos, texturas e formas em planos de profundidade; tipografia com hierarquia forte (título de impacto, palavra em destaque, pesos contrastantes); composição assimétrica e intencional, conduzindo o olhar à mensagem. Elementos editáveis em camadas. Não monte só blocos de texto em fundo colorido.`,
    `Use rigorosamente as cores, fontes e logo do kit da marca. Não coloque a legenda do post na arte.`,
    note ? `Orientação da equipe: ${note}` : "",
  ].filter(Boolean).join("\n");
}

/** Cria o design no Canva e espera ficar pronto (respeitando o intervalo pedido pelo Canva). */
export async function createInCanva(mcp: McpApi, args: { brief: string; brandKitId?: string; format: Content["format"]; references?: string[] }, onStep?: (s: string) => void, signal?: AbortSignal): Promise<CanvaDesign> {
  const r = await mcp.callTool(CANVA, "create-design", { brief: args.brief, format: FORMAT_NAME[args.format], ...(args.brandKitId ? { brand_kit_id: args.brandKitId } : {}), ...(args.references?.length ? { references: args.references.slice(0, 10) } : {}), user_intent: "Criar o post no Canva com o kit da marca e o texto aprovado" }, { cache: false });
  let job = payload<{ job_id?: string; status?: string; continuation_token?: string; polling_policy?: { wait_seconds?: number }; design?: CanvaDesign }>(r);
  if (!job.job_id) throw new Error("O Canva não iniciou a criação do design.");
  const started = Date.now();
  while (job.status !== "completed") {
    if (job.status === "failed" || job.status === "error") throw new Error("O Canva não conseguiu criar o design. Tente de novo.");
    if (Date.now() - started > 6 * 60_000) throw new Error("O Canva está demorando demais. Tente de novo em instantes.");
    if (signal?.aborted) throw new Error("Cancelado.");
    onStep?.("Canva montando o design…");
    await new Promise((ok) => setTimeout(ok, Math.max(5, job.polling_policy?.wait_seconds ?? 10) * 1000 + 500));
    const p = await mcp.callTool(CANVA, "get-create-design-async-job", { job_id: job.job_id, continuation_token: job.continuation_token, user_intent: "Acompanhar a criação do post no Canva" }, { cache: false });
    const next = payload<typeof job>(p);
    job = { ...next, job_id: next.job_id ?? job.job_id, continuation_token: next.continuation_token ?? job.continuation_token };
  }
  const d = job.design;
  if (!d?.id || !(d.edit_url || d.url)) throw new Error("O Canva terminou, mas não devolveu o link do design.");
  return d;
}

export function canvaErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  switch (code) {
    case "server_not_connected": return "Conecte o Canva em claude.ai › Configurações › Conectores.";
    case "not_granted": return "Permita que esta página use o Canva (menu de permissões da página) e tente de novo.";
    case "blocked_by_policy": return "O uso do Canva por páginas está bloqueado na sua organização.";
    case "rate_limited": return "Muitas chamadas ao Canva seguidas. Aguarde um pouco.";
    case "tool_error": return (e as { message?: string }).message || "O Canva recusou o pedido.";
    default: return e instanceof Error && e.message ? e.message : "Não foi possível falar com o Canva agora.";
  }
}

/** Leva uma imagem de endereço público (ex.: foto do Unsplash) para a biblioteca do Canva; devolve o id do asset. */
export async function uploadToCanva(mcp: McpApi, url: string, name: string): Promise<string | null> {
  const r = await mcp.callTool(CANVA, "upload-asset-from-url", { url, name: name.slice(0, 120), user_intent: "Levar a foto escolhida para o design do post no Canva" }, { cache: false });
  const p = payload<{ job?: { status?: string; asset?: { id?: string } } }>(r);
  return p.job?.status === "success" && p.job.asset?.id ? p.job.asset.id : null;
}
