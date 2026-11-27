import { prisma } from "@mibia/db";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { revokeTokenAction } from "./actions";
import { TokenForm } from "./token-form";

export const metadata = { title: "Conector do Claude" };
export const dynamic = "force-dynamic";

const EXAMPLES = [
  "Quais clientes precisam de atenção hoje?",
  "Crie o planejamento de janeiro da Padaria Pão Dourado com 12 posts",
  "Leia os documentos pendentes da Padaria e atualize a base de conhecimento",
  "Analise as imagens novas do banco da Padaria e coloque as tags",
  "Na pauta do dia 10, deixe o gancho mais curto",
];

export default async function ConnectorPage() {
  const user = await requireUser("ai.use");
  const tokens = await prisma.apiToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } });
  const publicUrl = process.env.MCP_PUBLIC_URL ?? "http://localhost:3001";
  const local = /localhost|127\.0\.0\.1/.test(publicUrl);

  return (
    <>
      <PageHeader title="Conector do Claude" description="Use seu Claude (claude.ai ou Claude Desktop) como a IA da plataforma: ele lê a base dos clientes, aplica as Skills e grava aqui, com as suas permissões." />
      {local && (
        <div className="mb-6">
          <Alert tone="error">
            O conector está configurado em {publicUrl}, que só funciona neste computador. Para usar no claude.ai, a plataforma precisa estar publicada num endereço HTTPS e a variável MCP_PUBLIC_URL deve apontar para ele.
          </Alert>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="1. Gere seu token pessoal"><TokenForm /></Card>
          <Card title="2. Conecte no Claude">
            <ol className="list-inside list-decimal space-y-2 text-sm text-slate-700">
              <li><span className="font-medium">claude.ai:</span> Configurações → Conectores → Adicionar conector personalizado → cole o endereço gerado.</li>
              <li><span className="font-medium">Claude Desktop:</span> Configurações → Desenvolvedor → Editar configuração → cole o trecho gerado e reinicie o app.</li>
              <li>Em uma conversa, ative o conector “mibia-marketing” e faça os pedidos abaixo.</li>
            </ol>
          </Card>
          <Card title="Seus tokens">
            {tokens.length === 0 ? <p className="text-sm text-slate-500">Nenhum token ainda.</p> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {tokens.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{t.name} <code className="ml-1 text-xs text-slate-500">{t.prefix}…</code></p>
                      <p className="text-xs text-slate-500">Criado {formatDateTime(t.createdAt)} · último uso {t.lastUsedAt ? formatDateTime(t.lastUsedAt) : "nunca"}</p>
                    </div>
                    {t.revokedAt ? <Badge>revogado</Badge> : (
                      <form action={revokeTokenAction.bind(null, t.id)}>
                        <ConfirmButton message={`Revogar "${t.name}"? O Claude conectado com ele perde o acesso na hora.`} className="text-xs text-red-600 hover:underline">Revogar</ConfirmButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card title="O que pedir ao Claude">
          <ul className="space-y-2 text-sm">{EXAMPLES.map((e) => <li key={e} className="rounded bg-slate-50 px-2 py-1.5 text-slate-700">“{e}”</li>)}</ul>
          <p className="mt-3 text-xs text-slate-500">Tudo que o Claude grava fica registrado na auditoria. Planejamentos chegam em revisão: a aprovação continua sendo sua.</p>
        </Card>
      </div>
    </>
  );
}
