import { FileText } from "lucide-react";
import { prisma } from "@mibia/db";
import { can } from "@mibia/core";
import { isInternalAiEnabled } from "@mibia/ai";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge, Card, EmptyState } from "@/components/ui";
import { deleteDocumentAction, rereadDocumentAction } from "../../actions";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { ConfirmButton } from "@/components/confirm-button";
import { UploadForm } from "./upload-form";

export default async function DocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const docs = await prisma.clientDocument.findMany({ where: { clientId: client.id }, orderBy: { createdAt: "desc" } });
  const canEdit = can(user.role, "knowledge.write");

  const STATUS: Record<string, { label: string; tone: "green" | "blue" | "red" | "gray" }> = {
    DONE: { label: "Lido pela IA", tone: "green" },
    PENDING: { label: isInternalAiEnabled() ? "IA lendo…" : "Aguardando o Claude", tone: "blue" },
    ERROR: { label: "Falha na leitura", tone: "red" },
    SKIPPED: { label: "Sem leitura automática — envie em PDF", tone: "gray" },
  };
  return (
    <div className="space-y-6">
      <AutoRefresh active={isInternalAiEnabled() && docs.some((d) => d.aiStatus === "PENDING")} />
      {canEdit && (
        <Card title="Enviar documentos" description="PDFs, documentos, planilhas, apresentações e materiais institucionais (até 25 MB cada).">
          <UploadForm clientId={client.id} />
        </Card>
      )}
      {docs.length === 0 ? (
        <EmptyState title="Nenhum documento" description="Materiais enviados aqui passam a fazer parte da base de conhecimento do cliente." />
      ) : (
        <div className="card divide-y divide-slate-100">
          {docs.map((d) => (
            <div key={d.id} className="px-4 py-3">
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <a href={`/api/files/${d.fileKey}`} className="block truncate text-sm font-medium hover:text-brand-700" target="_blank" rel="noreferrer">{d.title}</a>
                <p className="text-xs text-slate-500">{formatBytes(d.sizeBytes)} · enviado em {formatDate(d.createdAt)}</p>
              </div>
              <Badge tone={STATUS[d.aiStatus]?.tone ?? "gray"}>{STATUS[d.aiStatus]?.label ?? d.aiStatus}</Badge>
              {canEdit && (d.aiStatus === "ERROR" || d.aiStatus === "DONE") && (
                <form action={rereadDocumentAction.bind(null, client.id, d.id)}>
                  <button className="text-xs text-slate-500 hover:text-brand-700">Ler novamente</button>
                </form>
              )}
              {canEdit && (
                <form action={deleteDocumentAction.bind(null, client.id, d.id)}>
                  <ConfirmButton message={`Excluir "${d.title}"?`} className="text-xs text-slate-400 hover:text-red-600">Excluir</ConfirmButton>
                </form>
              )}
            </div>
            {d.summary && (
              <details className="ml-8 mt-2 text-sm">
                <summary className="cursor-pointer text-slate-500">Resumo e fatos-chave</summary>
                <p className="mt-2 whitespace-pre-line text-slate-700">{d.summary}</p>
                {d.keyFacts.length > 0 && <ul className="mt-2 list-inside list-disc text-slate-600">{d.keyFacts.map((f, i) => <li key={i}>{f}</li>)}</ul>}
              </details>
            )}
            {d.aiStatus === "ERROR" && d.aiError && <p className="ml-8 mt-1 text-xs text-red-600">{d.aiError}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
