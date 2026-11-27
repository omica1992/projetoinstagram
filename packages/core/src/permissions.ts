import type { Role } from "@mibia/db";

/**
 * Permissões do sistema (seção 15.2). Cada perfil recebe um conjunto fixo;
 * o backend verifica a permissão em toda ação — inclusive nas ferramentas chamadas pela IA.
 */
export const PERMISSIONS = [
  "client.read",
  "client.write",
  "client.delete",
  "knowledge.write",
  "brand.write",
  "asset.write",
  "plan.read",
  "plan.write",
  "plan.approve",
  "content.read",
  "content.write",
  "content.approve",
  "content.bulk",
  "design.write",
  "video.write",
  "schedule.write",
  "report.read",
  "skill.read",
  "skill.write",
  "ai.use",
  "ai.settings",
  "user.manage",
  "audit.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: ALL,
  STRATEGIST: [
    "client.read", "client.write", "knowledge.write", "brand.write", "asset.write",
    "plan.read", "plan.write", "plan.approve",
    "content.read", "content.write", "content.approve", "content.bulk",
    "schedule.write", "report.read", "skill.read", "ai.use", "audit.read",
  ],
  SOCIAL_MEDIA: [
    "client.read", "knowledge.write", "asset.write",
    "plan.read", "plan.write",
    "content.read", "content.write", "content.bulk",
    "schedule.write", "report.read", "skill.read", "ai.use",
  ],
  DESIGNER: [
    "client.read", "brand.write", "asset.write",
    "plan.read", "content.read", "content.write", "design.write", "ai.use",
  ],
  VIDEO_EDITOR: [
    "client.read", "asset.write", "plan.read", "content.read", "content.write", "video.write", "ai.use",
  ],
  REVIEWER: [
    "client.read", "plan.read", "content.read", "content.approve", "report.read", "ai.use",
  ],
  // Cliente com acesso restrito: só vê e aprova conteúdos dos próprios clientes
  CLIENT_APPROVER: ["client.read", "plan.read", "content.read", "content.approve", "report.read"],
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrador",
  STRATEGIST: "Estrategista",
  SOCIAL_MEDIA: "Social media",
  DESIGNER: "Designer",
  VIDEO_EDITOR: "Editor de vídeo",
  REVIEWER: "Revisor",
  CLIENT_APPROVER: "Cliente (aprovação)",
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export class ForbiddenError extends Error {
  constructor(message = "Você não tem permissão para esta ação.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function assertCan(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new ForbiddenError();
}
