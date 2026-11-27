"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { prisma } from "@mibia/db";
import { loginSchema } from "@mibia/core";
import { createSession, destroySession } from "@/lib/auth";
import type { ActionState } from "@/lib/action-state";

export async function loginAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const valid = user && user.active && (await bcrypt.compare(parsed.data.password, user.passwordHash));
  if (!valid) return { error: "E-mail ou senha incorretos." };

  await createSession(user.id);
  await prisma.auditLog.create({ data: { agencyId: user.agencyId, userId: user.id, action: "auth.login", entity: "User", entityId: user.id } });
  redirect("/");
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}
