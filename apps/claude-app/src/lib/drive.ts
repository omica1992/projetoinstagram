/**
 * Google Drive pelo conector do claude.ai (capacidade `mcp`): o acervo completo de cada cliente fica no Drive;
 * o app importa (otimizadas) só as imagens que vão para os posts. Chamadas usam a conta Google de quem está usando.
 */
export type McpApi = ClaudeCapabilityMap["mcp"];
export const DRIVE = "Google Drive";

export interface DriveItem {
  id: string; title: string; mimeType: string; parentId?: string; viewUrl?: string;
  fileSize?: string; fileExtension?: string; modifiedTime?: string;
}
export interface DriveFolderLink { id: string; name: string; url: string }

/** O conector do Google Drive só baixa arquivos de até 10 MB. */
export const DRIVE_MAX_BYTES = 10_000_000;
export const tooBig = (f: DriveItem) => Number(f.fileSize ?? 0) > DRIVE_MAX_BYTES;
export const isFolder = (f: DriveItem) => f.mimeType === "application/vnd.google-apps.folder";
export const isImage = (f: DriveItem) => /^image\/(jpeg|png|webp|gif)$/.test(f.mimeType);
export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

/** Aceita o link da pasta (".../folders/ID", "?id=ID") ou o próprio ID. */
export function parseFolderId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/) ?? s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

const q = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function search(mcp: McpApi, query: string, pageToken?: string, pageSize = 60) {
  const r = await mcp.callTool(DRIVE, "search_files", { query, pageSize, excludeContentSnippets: true, ...(pageToken ? { pageToken } : {}) }, { cache: { staleTime: 60_000, gcTime: 300_000 } });
  const p = (r.payload ?? {}) as { files?: DriveItem[]; nextPageToken?: string };
  return { files: Array.isArray(p.files) ? p.files : [], next: p.nextPageToken || undefined };
}

/** Conteúdo direto de uma pasta: subpastas e imagens. */
export function listFolder(mcp: McpApi, folderId: string, pageToken?: string) {
  return search(mcp, `parentId = '${q(folderId)}' and trashed = false and (mimeType = 'application/vnd.google-apps.folder' or mimeType contains 'image/')`, pageToken);
}

/** Busca imagens em qualquer nível dentro da pasta do cliente. */
export function searchImages(mcp: McpApi, rootId: string, text: string, pageToken?: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 4).map((w) => `title contains '${q(w)}'`).join(" and ");
  return search(mcp, `'${q(rootId)}' in ancestors and trashed = false and mimeType contains 'image/'${words ? ` and ${words}` : ""}`, pageToken);
}

/** Encontra pastas pelo nome (para vincular sem precisar colar o link). */
export function findFolders(mcp: McpApi, name: string) {
  return search(mcp, `mimeType = 'application/vnd.google-apps.folder' and trashed = false and title contains '${q(name.trim())}'`, undefined, 20);
}

export async function folderInfo(mcp: McpApi, id: string): Promise<DriveFolderLink> {
  const r = await mcp.callTool(DRIVE, "get_file_metadata", { fileId: id, excludeContentSnippets: true });
  const p = (r.payload ?? {}) as DriveItem;
  if (!p.id) throw new Error("Pasta não encontrada no Drive (confira o link e se a sua conta tem acesso).");
  if (!isFolder(p)) throw new Error("Esse link é de um arquivo, não de uma pasta.");
  return { id: p.id, name: p.title, url: p.viewUrl || folderUrl(p.id) };
}

function b64ToBlob(b64: string, type: string) {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Resumo do que o conector devolveu (para diagnosticar quando o download falha). */
export function describeResult(r: unknown): string {
  const res = r as { content?: unknown[]; payload?: unknown; structuredContent?: unknown };
  const blocks = (res?.content ?? []).map((b) => {
    const o = b as Record<string, unknown>;
    const keys = Object.keys(o).map((k) => {
      const v = o[k];
      if (typeof v === "string") return `${k}:${v.length > 80 ? `str(${v.length})` : JSON.stringify(v.slice(0, 80))}`;
      if (v && typeof v === "object") return `${k}:{${Object.keys(v).map((kk) => { const vv = (v as Record<string, unknown>)[kk]; return typeof vv === "string" ? `${kk}:${vv.length > 80 ? `str(${vv.length})` : JSON.stringify(vv)}` : kk; }).join(",")}}`;
      return k;
    });
    return `[${keys.join(" ")}]`;
  });
  const p = res?.payload;
  const ps = typeof p === "string" ? `str(${p.length})` : p && typeof p === "object" ? `{${Object.keys(p).join(",")}}` : String(p);
  return `blocos=${blocks.length} ${blocks.join(" ")} payload=${ps}`.slice(0, 900);
}

export class DriveDownloadError extends Error {
  constructor(message: string, public detail: string) { super(message); this.name = "DriveDownloadError"; }
}

/** Procura o conteúdo binário em qualquer formato que o conector use. */
function findData(r: unknown, fallbackType: string): { data: string; type: string } | null {
  const res = r as { content?: unknown[]; payload?: unknown; structuredContent?: unknown };
  const isB64 = (v: unknown): v is string => typeof v === "string" && v.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 2000));
  for (const b of res?.content ?? []) {
    const o = b as Record<string, unknown>;
    const inner = (o.resource ?? o.file ?? {}) as Record<string, unknown>;
    for (const [src, t] of [[o.data, o.mimeType], [o.blob, o.mimeType], [inner.blob, inner.mimeType], [inner.data, inner.mimeType], [o.base64, o.mimeType]] as [unknown, unknown][]) {
      if (isB64(src)) return { data: src, type: (typeof t === "string" && t) || fallbackType };
    }
  }
  for (const v of [res?.payload, res?.structuredContent]) {
    const o = (v ?? {}) as Record<string, unknown>;
    for (const k of ["content", "base64Content", "data", "blob"]) if (isB64(o[k])) return { data: o[k] as string, type: (typeof o.mimeType === "string" && o.mimeType) || fallbackType };
  }
  return null;
}

/** Baixa o arquivo do Drive (o conector devolve a imagem em base64). */
export async function downloadImage(mcp: McpApi, f: DriveItem): Promise<File> {
  let r: unknown;
  try { r = await mcp.callTool(DRIVE, "download_file_content", { fileId: f.id }, { cache: false }); }
  catch (e) {
    const err = e as { code?: string; message?: string };
    throw new DriveDownloadError(driveErrorMessage(e), `erro=${err.code ?? "?"} ${String(err.message ?? "").slice(0, 300)} tamanho=${f.fileSize ?? "?"}`);
  }
  const found = findData(r, f.mimeType);
  if (!found) throw new DriveDownloadError("O Drive respondeu, mas sem o conteúdo da imagem.", `${describeResult(r)} tamanho=${f.fileSize ?? "?"}`);
  return new File([b64ToBlob(found.data, found.type)], f.title.includes(".") ? f.title : `${f.title}.${f.fileExtension || "jpg"}`, { type: found.type });
}

/** Mensagens para falhas do conector. */
export function driveErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  switch (code) {
    case "server_not_connected": return "Conecte o Google Drive em claude.ai › Configurações › Conectores.";
    case "needs_reauth": return "A conexão com o Google Drive expirou. Reconecte em claude.ai › Configurações › Conectores.";
    case "not_in_manifest": case "not_granted": case "consent_required": return "O acesso ao Google Drive não foi permitido para esta página. Permita no aviso do claude.ai ou no menu de permissões da página.";
    case "selection_required": return "Você tem mais de um Google Drive conectado: escolha qual usar no aviso do claude.ai.";
    case "blocked_by_policy": return "A política da sua organização bloqueia esta ação do Google Drive.";
    case "server_unavailable": return "O Google Drive não respondeu. Tente de novo em instantes.";
    case "approval_required": return "Esta ação precisa da sua aprovação no aviso do claude.ai.";
    case "tool_error": return (e as { message?: string }).message || "O Google Drive recusou o pedido.";
  }
  return e instanceof Error && e.message ? e.message : "Não foi possível falar com o Google Drive.";
}

const STOP = new Set(("usar use usa usando coloque colocar com sem para por pela pelo das dos nas nos uma umas uns que mais menos muito pouco bem mais " +
  "imagem imagens foto fotos fotografia fotografias design arte artes post posts carrossel slide slides layout peca pecas " +
  "maior menor grande pequena pequeno titulo texto cor cores fundo logo marca deixar fazer quero precisa sempre tambem").split(" "));
/** Palavras de busca a partir do pedido ("usar fotos da equipe" → ["equipe"]). */
export function keywordsFrom(text: string): string[] {
  const words = text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]{4,}/g) ?? [];
  return Array.from(new Set(words.filter((w) => !STOP.has(w)).map((w) => (w.length > 5 && w.endsWith("s") ? w.slice(0, -1) : w)))).slice(0, 4);
}

/** Imagens do cliente no Drive ligadas a uma palavra: no nome do arquivo ou dentro de pastas com esse nome. */
export async function findImagesFor(mcp: McpApi, rootId: string, keyword: string, limit = 12): Promise<DriveItem[]> {
  const [byName, folders] = await Promise.all([
    searchImages(mcp, rootId, keyword).then((r) => r.files).catch(() => [] as DriveItem[]),
    search(mcp, `'${q(rootId)}' in ancestors and trashed = false and mimeType = 'application/vnd.google-apps.folder' and title contains '${q(keyword)}'`, undefined, 5).then((r) => r.files).catch(() => [] as DriveItem[]),
  ]);
  const inFolders = (await Promise.all(folders.slice(0, 3).map((f) => search(mcp, `'${q(f.id)}' in ancestors and trashed = false and mimeType contains 'image/'`, undefined, limit).then((r) => r.files).catch(() => [] as DriveItem[])))).flat();
  const seen = new Set<string>();
  return [...byName, ...inFolders].filter((f) => isImage(f) && !seen.has(f.id) && seen.add(f.id)).slice(0, limit);
}
