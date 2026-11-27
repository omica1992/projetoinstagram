import Link from "next/link";
import { ExternalLink, FileText, Trash2 } from "lucide-react";
import { prisma, type ReferenceType } from "@mibia/db";
import { can } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { cn, formatDate } from "@/lib/utils";
import { Badge, Card, EmptyState } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { deleteReferenceAction } from "../../library-actions";
import { REFERENCE_TYPE_LABELS } from "./labels";
import { ReferenceForm } from "./reference-form";

const TYPES = Object.keys(REFERENCE_TYPE_LABELS) as ReferenceType[];

export default async function ReferencesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tipo?: string }> }) {
  const { id } = await params;
  const { tipo } = await searchParams;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const canEdit = can(user.role, "asset.write");
  const filter = TYPES.includes(tipo as ReferenceType) ? (tipo as ReferenceType) : undefined;
  const refs = await prisma.reference.findMany({ where: { clientId: client.id, ...(filter ? { type: filter } : {}) }, orderBy: { createdAt: "desc" } });
  const base = `/clientes/${client.id}/referencias`;

  return (
    <div className="space-y-6">
      {canEdit && (
        <Card title="Nova referência" description="A IA consulta estas referências ao sugerir conteúdos e designs.">
          <ReferenceForm clientId={client.id} />
        </Card>
      )}
      <div className="flex flex-wrap gap-2 text-sm">
        <Link href={base} className={cn("rounded-full border px-3 py-1", !filter ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-200 bg-white")}>Todas</Link>
        {TYPES.map((t) => (
          <Link key={t} href={`${base}?tipo=${t}`} className={cn("rounded-full border px-3 py-1", filter === t ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-200 bg-white")}>{REFERENCE_TYPE_LABELS[t]}</Link>
        ))}
      </div>
      {refs.length === 0 ? (
        <EmptyState title="Nenhuma referência" description="Guarde posts, campanhas, designs e textos que servem de inspiração para este cliente." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {refs.map((r) => {
            const isImage = r.mimeType?.startsWith("image/");
            return (
              <div key={r.id} className="card flex gap-3 p-4">
                {r.fileKey && isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/files/${r.fileKey}`} alt={r.title} className="h-20 w-20 shrink-0 rounded object-cover" />
                ) : r.fileKey ? (
                  <a href={`/api/files/${r.fileKey}`} target="_blank" rel="noreferrer" className="flex h-20 w-20 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-400"><FileText className="h-8 w-8" /></a>
                ) : null}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start gap-2">
                    <p className="flex-1 font-medium">{r.title}</p>
                    <Badge tone="blue">{REFERENCE_TYPE_LABELS[r.type]}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-xs text-slate-500">
                    {r.theme && <span>Tema: {r.theme}</span>}
                    {r.format && <span>Formato: {r.format}</span>}
                    {r.style && <span>Estilo: {r.style}</span>}
                  </div>
                  {r.content && <p className="line-clamp-3 whitespace-pre-line text-sm text-slate-600">{r.content}</p>}
                  {r.notes && <p className="text-sm text-slate-600"><span className="text-slate-400">Obs.:</span> {r.notes}</p>}
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    {r.url && <a href={r.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 text-brand-700 hover:underline"><ExternalLink className="h-3 w-3" /> Abrir link</a>}
                    <span className="text-slate-400">{formatDate(r.createdAt)}</span>
                    {canEdit && (
                      <form action={deleteReferenceAction.bind(null, client.id, r.id)} className="ml-auto">
                        <ConfirmButton message={`Excluir a referência "${r.title}"?`} label="Excluir" className="text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></ConfirmButton>
                      </form>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
