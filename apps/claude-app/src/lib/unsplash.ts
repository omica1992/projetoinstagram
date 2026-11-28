/**
 * Unsplash pelo conector do claude.ai (capacidade `mcp`): banco de fotos profissionais externo.
 * Toda foto usada passa por `download_asset` (registra o download, como o Unsplash exige) e guarda o crédito do fotógrafo.
 */
export type McpApi = ClaudeCapabilityMap["mcp"];
export const UNSPLASH = "Unsplash";

export interface StockPhoto {
  id: string; description: string; color: string; width: number; height: number;
  thumb: string; small: string; author: string; authorUrl: string; pageUrl: string;
}

const payload = <T,>(r: { payload?: unknown }): T => {
  const p = r?.payload as unknown;
  if (typeof p === "string") { try { return JSON.parse(p) as T; } catch { return {} as T; } }
  return (p ?? {}) as T;
};
const https = (u: unknown) => (typeof u === "string" && /^https:\/\//.test(u) ? u : "");

interface RawPhoto {
  id: string; description?: string | null; alt_description?: string | null; color?: string; width?: number; height?: number;
  urls?: { thumb?: string; small?: string }; links?: { html?: string }; user?: { name?: string; links?: { html?: string } };
}

export async function searchPhotos(mcp: McpApi, query: string, opts: { orientation?: "portrait" | "landscape" | "squarish"; perPage?: number; page?: number } = {}): Promise<{ total: number; photos: StockPhoto[] }> {
  const r = await mcp.callTool(UNSPLASH, "search_photos", {
    query, per_page: opts.perPage ?? 20, page: opts.page ?? 1, lang: "pt", content_filter: "high", plus: "none",
    ...(opts.orientation ? { orientation: opts.orientation } : {}),
  }, { cache: { staleTime: 300_000, gcTime: 600_000 } });
  const p = payload<{ total?: number; results?: RawPhoto[] }>(r);
  const photos = (p.results ?? []).filter((x) => x?.id).map((x) => ({
    id: String(x.id),
    description: String(x.description || x.alt_description || "").trim(),
    color: /^#[0-9a-f]{6}$/i.test(x.color ?? "") ? x.color! : "#cccccc",
    width: Number(x.width) || 0, height: Number(x.height) || 0,
    thumb: https(x.urls?.thumb), small: https(x.urls?.small),
    author: String(x.user?.name ?? "").trim() || "Fotógrafo no Unsplash",
    authorUrl: https(x.user?.links?.html), pageUrl: https(x.links?.html),
  }));
  return { total: Number(p.total) || photos.length, photos };
}

/** Registra o download no Unsplash e devolve o endereço da foto em resolução de uso. */
export async function downloadUrl(mcp: McpApi, id: string): Promise<string> {
  const r = await mcp.callTool(UNSPLASH, "download_asset", { asset_id: id }, { cache: false });
  const url = https(payload<{ url?: string }>(r).url);
  if (!url) throw new Error("O Unsplash não devolveu o endereço da foto.");
  return url;
}

export const creditText = (p: Pick<StockPhoto, "author">) => `Foto de ${p.author} no Unsplash`;

export function unsplashErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  switch (code) {
    case "server_not_connected": return "Conecte o Unsplash em claude.ai › Configurações › Conectores.";
    case "not_granted": return "Permita que esta página use o Unsplash (menu de permissões da página) e tente de novo.";
    case "blocked_by_policy": return "O uso do Unsplash por páginas está bloqueado na sua organização.";
    case "rate_limited": return "Limite de buscas do Unsplash atingido. Aguarde um pouco.";
    case "tool_error": return (e as { message?: string }).message || "O Unsplash recusou o pedido.";
    default: return e instanceof Error && e.message ? e.message : "Não foi possível falar com o Unsplash agora.";
  }
}
