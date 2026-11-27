import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma, type Role } from "@mibia/db";
import { can, type ActorContext, type Permission } from "@mibia/core";

export const SESSION_COOKIE = "mibia_session";
const SESSION_DAYS = 14;

const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  agencyId: string;
  agencyName: string;
  actor: ActorContext;
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { include: { agency: true, clientAccess: true } } },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  const u = session.user;
  const restricted = u.role === "CLIENT_APPROVER" || u.clientAccess.length > 0;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    agencyId: u.agencyId,
    agencyName: u.agency.name,
    actor: {
      userId: u.id,
      agencyId: u.agencyId,
      role: u.role,
      allowedClientIds: restricted ? u.clientAccess.map((a) => a.clientId) : null,
    },
  };
}

/** Usuário logado ou redireciona para o login. */
export async function requireUser(permission?: Permission): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (permission && !can(user.role, permission)) redirect("/?erro=permissao");
  return user;
}
