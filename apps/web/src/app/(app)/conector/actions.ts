"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertCan, generateToken } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";

export interface TokenState extends ActionState {
  token?: string;
  url?: string;
}

export async function createTokenAction(_: TokenState, fd: FormData): Promise<TokenState> {
  try {
    const user = await requireUser();
    assertCan(user.role, "ai.use");
    const name = z.string().trim().min(2, "Dê um nome ao token (ex.: Claude do notebook).").max(60).parse(fd.get("name"));
    const active = await prisma.apiToken.count({ where: { userId: user.id, revokedAt: null } });
    if (active >= 10) return { error: "Limite de 10 tokens ativos. Revogue um antes de criar outro." };
    const t = generateToken();
    const row = await prisma.apiToken.create({ data: { userId: user.id, name, tokenHash: t.hash, prefix: t.prefix } });
    await audit(user, "connector.token.create", "ApiToken", row.id, { name });
    revalidatePath("/conector");
    const base = (process.env.MCP_PUBLIC_URL ?? "http://localhost:3001").replace(/\/$/, "");
    return { ok: true, token: t.token, url: `${base}/mcp/${t.token}` };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function revokeTokenAction(tokenId: string) {
  const user = await requireUser();
  const row = await prisma.apiToken.findFirst({ where: { id: tokenId, userId: user.id, revokedAt: null } });
  if (!row) return;
  await prisma.apiToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
  await audit(user, "connector.token.revoke", "ApiToken", row.id, { name: row.name });
  revalidatePath("/conector");
}
