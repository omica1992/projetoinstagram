import "server-only";
import { notFound } from "next/navigation";
import { prisma } from "@mibia/db";
import { canAccessClient } from "@mibia/core";
import type { CurrentUser } from "./auth";

/** Busca um cliente garantindo que o usuário pode acessá-lo; senão, 404 (não revela existência). */
export async function getClientOr404(user: CurrentUser, id: string) {
  const client = await prisma.client.findUnique({ where: { id }, include: { profile: true, brand: true } });
  if (!client || !canAccessClient(user.actor, client)) notFound();
  return client;
}
