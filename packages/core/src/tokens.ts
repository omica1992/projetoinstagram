import crypto from "node:crypto";

/** Tokens pessoais do conector do Claude. Só o hash vai para o banco. */
export const TOKEN_PREFIX = "mibia_";

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function generateToken() {
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), prefix: token.slice(0, TOKEN_PREFIX.length + 6) };
}
