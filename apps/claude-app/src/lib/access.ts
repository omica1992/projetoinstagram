import type { Platform } from "./platform";

/**
 * Usuários e permissões.
 *
 * O login e o nível de cada pessoa vêm do compartilhamento do claude.ai (só o Proprietário convida):
 *   Proprietário e Editores — tudo, inclusive enviar arquivos e publicar Skills;
 *   Colaboradores — usam a plataforma e alteram dados; não enviam arquivos nem publicam Skills;
 *   Leitores e comentaristas — só consultam.
 * Por cima disso, o Proprietário/Editores definem aqui, para cada pessoa: status, tipo (equipe ou cliente)
 * e os clientes que ela enxerga. `members/<id>` é escrito pela própria pessoa (registro de acesso);
 * `access/<id>` só por Editores e acima (regra do banco).
 */
export type Level = "owner" | "editor" | "collab" | "reader";
export type AccessStatus = "PENDING" | "ACTIVE" | "INACTIVE" | "BLOCKED";
export type AccessKind = "TEAM" | "CLIENT";

export interface Member { id: string; firstSeen: string; lastSeen: string; level: Level; addedBy?: string | null }
export interface Access { id: string; status: AccessStatus; kind: AccessKind; clientIds: string[]; updatedAt?: string; updatedBy?: string | null }
export interface AccessConfig { requireApproval: boolean }

export const LEVEL_LABEL: Record<Level, string> = { owner: "Proprietário", editor: "Editor", collab: "Colaborador", reader: "Leitor / comentarista" };
export const LEVEL_CAN: Record<Level, string> = {
  owner: "Tudo: clientes, planejamentos, produção, arquivos, Skills e usuários",
  editor: "Tudo: clientes, planejamentos, produção, envio de arquivos, edição e publicação de Skills, usuários",
  collab: "Usa a plataforma e altera dados (clientes, planejamentos, cards, aprovações). Não envia arquivos nem publica Skills",
  reader: "Só consulta",
};
export const STATUS_LABEL: Record<AccessStatus, string> = { PENDING: "Pendente", ACTIVE: "Ativo", INACTIVE: "Inativo", BLOCKED: "Bloqueado" };
export const KIND_LABEL: Record<AccessKind, string> = { TEAM: "Equipe", CLIENT: "Cliente" };
export const CONFIG_ID = "_config";

export function levelOf(p: Pick<Platform, "isOwner" | "canAdmin" | "canWrite">): Level {
  return p.isOwner ? "owner" : p.canAdmin ? "editor" : p.canWrite ? "collab" : "reader";
}

export interface Scope {
  /** Pode usar a plataforma agora */
  allowed: boolean;
  /** Motivo do bloqueio (para a tela de aviso) */
  reason?: "PENDING" | "INACTIVE" | "BLOCKED" | "NO_CLIENT";
  /** Vê todos os clientes */
  allClients: boolean;
  clientIds: Set<string>;
  /** Usuário do cliente: interface simplificada (aprovações) */
  portal: boolean;
  /** Pode gerenciar usuários */
  admin: boolean;
}

/** Regras de acesso efetivas de quem está vendo a página. Proprietário e Editores nunca ficam bloqueados. */
export function scopeOf(p: Pick<Platform, "isOwner" | "canAdmin" | "canWrite" | "userId">, access: Access | null | undefined, config: AccessConfig | null | undefined): Scope {
  const admin = p.isOwner || p.canAdmin;
  const all: Scope = { allowed: true, allClients: true, clientIds: new Set(), portal: false, admin };
  if (admin || !p.userId) return all;
  const status = access?.status ?? "PENDING";
  if (status === "INACTIVE" || status === "BLOCKED") return { ...all, allowed: false, reason: status };
  if (status === "PENDING" && (config?.requireApproval ?? true)) return { ...all, allowed: false, reason: "PENDING" };
  const ids = new Set(access?.clientIds ?? []);
  if (access?.kind === "CLIENT") {
    if (!ids.size) return { ...all, allowed: false, reason: "NO_CLIENT", portal: true };
    return { allowed: true, allClients: false, clientIds: ids, portal: true, admin: false };
  }
  return { allowed: true, allClients: ids.size === 0, clientIds: ids, portal: false, admin: false };
}

export const inScope = (s: Scope, clientId: string) => s.allClients || s.clientIds.has(clientId);
