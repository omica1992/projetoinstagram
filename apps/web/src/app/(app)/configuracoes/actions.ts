"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@mibia/db";
import { assertCan } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { toErrorState, type ActionState } from "@/lib/action-state";

const ROLES = ["ADMIN", "STRATEGIST", "SOCIAL_MEDIA", "DESIGNER", "VIDEO_EDITOR", "REVIEWER", "CLIENT_APPROVER"] as const;

const userSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome."),
  email: z.string().trim().toLowerCase().email("E-mail inválido."),
  password: z.string().min(8, "A senha inicial precisa de pelo menos 8 caracteres."),
  role: z.enum(ROLES),
  clientIds: z.array(z.string()),
});

export async function createUserAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireUser();
    assertCan(user.role, "user.manage");
    const data = userSchema.parse({
      name: formData.get("name"),
      email: formData.get("email"),
      password: formData.get("password"),
      role: formData.get("role"),
      clientIds: formData.getAll("clientIds").map(String),
    });
    if (data.role === "CLIENT_APPROVER" && data.clientIds.length === 0) {
      return { error: "Usuários do tipo Cliente precisam ter ao menos um cliente liberado." };
    }
    if (await prisma.user.findUnique({ where: { email: data.email } })) return { error: "Já existe um usuário com este e-mail." };
    // Só libera clientes da própria agência
    const clients = await prisma.client.findMany({ where: { agencyId: user.agencyId, id: { in: data.clientIds } }, select: { id: true } });
    const created = await prisma.user.create({
      data: {
        agencyId: user.agencyId,
        name: data.name,
        email: data.email,
        role: data.role,
        passwordHash: await bcrypt.hash(data.password, 10),
        clientAccess: { create: clients.map((c) => ({ clientId: c.id })) },
      },
    });
    await audit(user, "user.create", "User", created.id, { email: data.email, role: data.role });
    revalidatePath("/configuracoes");
    return { ok: true, message: `Usuário ${data.name} criado.` };
  } catch (e) {
    return toErrorState(e);
  }
}

export async function toggleUserAction(userId: string) {
  const user = await requireUser();
  assertCan(user.role, "user.manage");
  const target = await prisma.user.findFirst({ where: { id: userId, agencyId: user.agencyId } });
  if (!target || target.id === user.id) return;
  await prisma.user.update({ where: { id: target.id }, data: { active: !target.active } });
  if (target.active) await prisma.session.deleteMany({ where: { userId: target.id } });
  await audit(user, target.active ? "user.deactivate" : "user.activate", "User", target.id);
  revalidatePath("/configuracoes");
}
