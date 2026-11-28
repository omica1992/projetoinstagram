/**
 * Acesso às capacidades do claude.ai (banco, usuário, Claude, arquivos).
 * Cada uma pode estar ausente (null) — a interface se adapta em vez de quebrar.
 */
export type Db = ClaudeCapabilityMap["db"];
export type UserApi = ClaudeCapabilityMap["user"];
export type SampleFn = ClaudeCapabilityMap["sample"];
export type AssetsApi = ClaudeCapabilityMap["assets"];
export type DownloadsApi = ClaudeCapabilityMap["downloads"];
export type McpApi = ClaudeCapabilityMap["mcp"];

export interface Platform {
  db: Db | null;
  user: UserApi | null;
  sample: SampleFn | null;
  assets: AssetsApi | null;
  downloads: DownloadsApi | null;
  mcp: McpApi | null;
  userId: string | null;
  canWrite: boolean;
  canAdmin: boolean;
  isOwner: boolean;
}

export async function initPlatform(): Promise<Platform> {
  const c = (window as Window).claude;
  if (!c?.use) return { db: null, user: null, sample: null, assets: null, downloads: null, mcp: null, userId: null, canWrite: false, canAdmin: false, isOwner: false };
  const [db, user, sample, assets, downloads, mcp] = await Promise.all([
    c.use("db").catch(() => null),
    c.use("user").catch(() => null),
    c.use("sample").catch(() => null),
    c.use("assets").catch(() => null),
    c.use("downloads").catch(() => null),
    c.use("mcp").catch(() => null),
  ]);
  const userId = user ? await user.id().catch(() => null) : null;
  const canWrite = user ? (await user.can("data.write").catch(() => null)) ?? true : Boolean(db);
  const canAdmin = user ? await user.canEdit().catch(() => false) : false;
  const isOwner = user ? await user.isOwner().catch(() => false) : false;
  return { db, user, sample, assets, downloads, mcp, userId, canWrite: Boolean(canWrite), canAdmin, isOwner };
}

/** Mensagens para os erros de chamada ao Claude (sample). */
export function sampleErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  switch (code) {
    case "not_granted": return "Você não permitiu que esta página use o Claude. Recarregue e permita para usar a IA.";
    case "rate_limited": return "Muitas solicitações seguidas ou limite de uso do seu plano atingido. Aguarde um pouco e tente de novo.";
    case "prompt_too_large": return "O pedido ficou grande demais. Reduza a quantidade de itens ou de texto.";
    case "invalid_json": return "A resposta do Claude veio num formato inesperado. Tente de novo.";
    case "refused": return "O Claude recusou este pedido. Reformule e tente de novo.";
    case "cancelled": return "Cancelado.";
    case "session_expired": return "Sua sessão expirou. Recarregue a página.";
    case "sampling_disabled": return "O uso do Claude por páginas está desativado na sua conta ou organização.";
    case "images_unavailable": case "image_rejected": return "Não foi possível enviar a imagem ao Claude (formato ou tamanho).";
    default: return "Não foi possível falar com o Claude agora. Tente de novo em instantes.";
  }
}

export function dbErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  if (code === "quota_exceeded") return "O espaço do banco de dados desta página acabou. Apague itens antigos (ex.: auditoria) para continuar.";
  if (code === "invalid_argument") return "Você não tem permissão para alterar estes dados (ou o item ficou grande demais).";
  if (code === "resource_exhausted") return "Muitas operações seguidas. Aguarde alguns segundos.";
  return "Não foi possível salvar agora. Tente de novo.";
}
