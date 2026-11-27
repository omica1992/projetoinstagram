import { prisma } from "@mibia/db";
import { actorForUser, hashToken, TOKEN_PREFIX, type ActorContext } from "@mibia/core";

/** Valida o token pessoal e devolve o contexto do usuário dono dele (com as mesmas permissões da interface). */
export async function actorFromToken(token: string | undefined | null): Promise<ActorContext | null> {
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;
  const row = await prisma.apiToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!row || row.revokedAt || !row.user.active) return null;
  // Atualiza "último uso" no máximo uma vez por minuto
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  }
  return actorForUser(row.userId);
}
