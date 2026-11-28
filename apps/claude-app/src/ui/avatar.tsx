import type { Client } from "../lib/model";
import { cx } from "./kit";

/** Foto de perfil do cliente em círculo; sem foto, mostra as iniciais. */
export function ClientAvatar({ client, size = 32, className }: { client?: Pick<Client, "name" | "avatarUrl"> | null; size?: number; className?: string }) {
  const name = client?.name ?? "?";
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <span className={cx("avatar", className)} style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38) }} aria-hidden="true">
      {client?.avatarUrl ? <img src={client.avatarUrl} alt="" /> : initials}
    </span>
  );
}
