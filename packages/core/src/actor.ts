import { prisma } from "@mibia/db";
import type { ActorContext } from "./scope";

/** Recria o contexto de um usuário (usado por jobs em segundo plano, que agem em nome de quem pediu). */
export async function actorForUser(userId: string): Promise<ActorContext> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { clientAccess: true } });
  if (!u.active) throw new Error("Usuário inativo.");
  const restricted = u.role === "CLIENT_APPROVER" || u.clientAccess.length > 0;
  return {
    userId: u.id,
    agencyId: u.agencyId,
    role: u.role,
    allowedClientIds: restricted ? u.clientAccess.map((a) => a.clientId) : null,
  };
}

/** Nomes das filas compartilhadas entre web e worker. */
export const QUEUES = { automations: "automations", ai: "ai-tasks" } as const;
export type AiJob =
  | { name: "IMAGE_TAGGING"; data: { assetId: string; userId: string } }
  | { name: "DOCUMENT_READING"; data: { documentId: string; userId: string } }
  | { name: "PLAN_GENERATION"; data: { planId: string; userId: string } };
