import { FileText } from "lucide-react";
import { prisma } from "@mibia/db";
import { can } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge, Card, EmptyState } from "@/components/ui";
import { deleteDocumentAction } from "../../actions";
import { UploadForm } from "./upload-form";

export default async function DocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const docs = await prisma.clientDocument.findMany({ where: { clientId: client.id }, orderBy: { createdAt: "desc" } });
  const canEdit = can(user.role, "knowledge.write");

  return (
    <div className="space-y-6">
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
            <div key={d.id} className="flex items-center gap-3 px-4 py-3">
              <FileText className="h-5 w-5 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <a href={`/api/files/${d.fileKey}`} className="block truncate text-sm font-medium hover:text-brand-700" target="_blank" rel="noreferrer">{d.title}</a>
                <p className="text-xs text-slate-500">{formatBytes(d.sizeBytes)} · enviado em {formatDate(d.createdAt)}</p>
              </div>
              {d.extractedText || d.summary ? <Badge tone="green">No contexto da IA</Badge> : <Badge tone="amber">Leitura pela IA pendente</Badge>}
              {canEdit && (
                <form action={deleteDocumentAction.bind(null, client.id, d.id)}>
                  <button className="text-xs text-slate-400 hover:text-red-600">Excluir</button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
