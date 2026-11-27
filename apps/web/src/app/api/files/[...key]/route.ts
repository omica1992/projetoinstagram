import { prisma } from "@mibia/db";
import { canAccessClient } from "@mibia/core";
import { getCurrentUser } from "@/lib/auth";
import { clientIdFromKey, readFileByKey } from "@/lib/storage";

// Download de arquivos com verificação de acesso ao cliente dono do arquivo
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Não autenticado", { status: 401 });
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join("/");
  const clientId = clientIdFromKey(key);
  const client = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { id: true, agencyId: true } }) : null;
  if (!client || !canAccessClient(user.actor, client)) return new Response("Não encontrado", { status: 404 });

  // O arquivo precisa estar registrado em alguma tabela do cliente
  const doc =
    (await prisma.clientDocument.findFirst({ where: { fileKey: key, clientId: client.id }, select: { mimeType: true, title: true } })) ??
    (await prisma.asset.findFirst({ where: { fileKey: key, clientId: client.id }, select: { mimeType: true, title: true } })) ??
    (await prisma.reference.findFirst({ where: { fileKey: key, clientId: client.id }, select: { mimeType: true, title: true } }));
  if (!doc) return new Response("Não encontrado", { status: 404 });
  try {
    const bytes = await readFileByKey(key);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": doc.mimeType ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        // SVG enviado por usuário não pode executar script no domínio
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(doc.title)}`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return new Response("Não encontrado", { status: 404 });
  }
}
