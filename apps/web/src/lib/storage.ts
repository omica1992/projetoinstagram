import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Armazenamento de arquivos. Driver "local" grava em STORAGE_LOCAL_DIR (desenvolvimento).
 * O driver S3/R2 entra na próxima etapa com a mesma interface.
 * As chaves sempre começam por clients/<clientId>/ — base do controle de acesso no download.
 */
const ROOT = path.resolve(process.cwd(), "../..", process.env.STORAGE_LOCAL_DIR ?? "./storage");

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function safeName(name: string) {
  return name.normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-120);
}

export async function saveClientFile(clientId: string, area: string, file: File) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Arquivo acima de 25 MB.");
  const key = `clients/${clientId}/${area}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const full = path.join(ROOT, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  const bytes = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(full, bytes);
  return { key, bytes, mimeType: file.type || "application/octet-stream", size: file.size };
}

export async function readFileByKey(key: string): Promise<Buffer> {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) throw new Error("Caminho inválido.");
  return fs.readFile(full);
}

export async function deleteFileByKey(key: string) {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) return;
  await fs.rm(full, { force: true });
}

export function clientIdFromKey(key: string): string | null {
  const m = /^clients\/([^/]+)\//.exec(key);
  return m ? m[1] : null;
}
