import type { Role } from "@mibia/db";
import { ForbiddenError } from "./permissions";

/**
 * Contexto de quem está agindo. Toda consulta e toda ferramenta da IA recebem este objeto —
 * nunca um clientId vindo do texto do modelo (regra 2: a IA não mistura clientes).
 */
export interface ActorContext {
  userId: string;
  agencyId: string;
  role: Role;
  /** Se definido, o usuário só acessa estes clientes (sempre definido para CLIENT_APPROVER). */
  allowedClientIds: string[] | null;
}

/** Filtro Prisma para listar clientes visíveis ao ator. */
export function clientScope(actor: ActorContext) {
  return {
    agencyId: actor.agencyId,
    ...(actor.allowedClientIds ? { id: { in: actor.allowedClientIds } } : {}),
  };
}

/** Filtro Prisma para entidades que pertencem a um cliente (clientId). */
export function clientOwnedScope(actor: ActorContext) {
  return {
    client: clientScope(actor),
  };
}

export function canAccessClient(
  actor: ActorContext,
  client: { id: string; agencyId: string },
): boolean {
  if (client.agencyId !== actor.agencyId) return false;
  if (actor.allowedClientIds && !actor.allowedClientIds.includes(client.id)) return false;
  return true;
}

export function assertClientAccess(
  actor: ActorContext,
  client: { id: string; agencyId: string } | null | undefined,
): asserts client is { id: string; agencyId: string } {
  if (!client || !canAccessClient(actor, client)) {
    throw new ForbiddenError("Cliente não encontrado ou sem acesso.");
  }
}
