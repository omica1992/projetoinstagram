import "server-only";
import { prisma, type Prisma } from "@mibia/db";
import type { CurrentUser } from "./auth";

export async function audit(
  user: CurrentUser,
  action: string,
  entity: string,
  entityId?: string,
  data: Prisma.InputJsonValue = {},
  clientId?: string,
) {
  await prisma.auditLog.create({
    data: { agencyId: user.agencyId, userId: user.id, clientId, action, entity, entityId, data },
  });
}
