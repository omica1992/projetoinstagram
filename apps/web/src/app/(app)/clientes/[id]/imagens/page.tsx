import Link from "next/link";
import { Folder, Search, Star, X } from "lucide-react";
import { isInternalAiEnabled } from "@mibia/ai";
import { prisma, type Prisma } from "@mibia/db";
import { can } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { cn } from "@/lib/utils";
import { Card, EmptyState } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { AssetCard } from "@/components/library/asset-card";
import { AssetEditForm } from "@/components/library/asset-edit-form";
import { AssetUploadForm } from "@/components/library/asset-upload-form";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { FolderForm } from "@/components/library/folder-form";
import { deleteFolderAction } from "../../library-actions";

type Search = { q?: string; pasta?: string; fav?: string; editar?: string };

export default async function ImageBankPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const canEdit = can(user.role, "asset.write");

  const q = (sp.q ?? "").trim();
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const where: Prisma.AssetWhereInput = {
    clientId: client.id,
    kind: { in: ["IMAGE", "VIDEO"] },
    ...(sp.pasta === "sem" ? { folderId: null } : sp.pasta ? { folderId: sp.pasta } : {}),
    ...(sp.fav ? { favorite: true } : {}),
    ...(words.length
      ? {
          AND: words.map((w) => ({
            OR: [
              { title: { contains: w, mode: "insensitive" as const } },
              { aiDescription: { contains: w, mode: "insensitive" as const } },
              { tags: { has: w } },
              { aiTags: { has: w } },
            ],
          })),
        }
      : {}),
  };

  const [assets, folders, total] = await Promise.all([
    prisma.asset.findMany({ where, orderBy: [{ favorite: "desc" }, { createdAt: "desc" }], take: 200 }),
    prisma.assetFolder.findMany({ where: { clientId: client.id }, orderBy: { name: "asc" }, include: { _count: { select: { assets: true } } } }),
    prisma.asset.count({ where: { clientId: client.id, kind: { in: ["IMAGE", "VIDEO"] } } }),
  ]);
  const editing = sp.editar ? assets.find((a) => a.id === sp.editar) : undefined;

  const base = `/clientes/${client.id}/imagens`;
  const link = (patch: Partial<Search>) => {
    const next = { q: sp.q, pasta: sp.pasta, fav: sp.fav, ...patch };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    return qs ? `${base}?${qs}` : base;
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <AutoRefresh active={isInternalAiEnabled() && assets.some((a) => a.aiStatus === "PENDING")} />
      <aside className="space-y-4">
        <nav className="space-y-0.5 text-sm">
          <Link href={link({ pasta: undefined, fav: undefined })} className={cn("flex items-center gap-2 rounded px-2 py-1.5", !sp.pasta && !sp.fav ? "bg-brand-50 text-brand-700" : "hover:bg-slate-100")}>
            Todas <span className="ml-auto text-xs text-slate-400">{total}</span>
          </Link>
          <Link href={link({ fav: "1", pasta: undefined })} className={cn("flex items-center gap-2 rounded px-2 py-1.5", sp.fav ? "bg-brand-50 text-brand-700" : "hover:bg-slate-100")}>
            <Star className="h-3.5 w-3.5" /> Favoritas
          </Link>
          <Link href={link({ pasta: "sem", fav: undefined })} className={cn("flex items-center gap-2 rounded px-2 py-1.5", sp.pasta === "sem" ? "bg-brand-50 text-brand-700" : "hover:bg-slate-100")}>
            Sem pasta
          </Link>
          {folders.map((f) => (
            <div key={f.id} className={cn("group flex items-center gap-2 rounded px-2 py-1.5", sp.pasta === f.id ? "bg-brand-50 text-brand-700" : "hover:bg-slate-100")}>
              <Link href={link({ pasta: f.id, fav: undefined })} className="flex min-w-0 flex-1 items-center gap-2">
                <Folder className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{f.name}</span>
              </Link>
              <span className="text-xs text-slate-400">{f._count.assets}</span>
              {canEdit && (
                <form action={deleteFolderAction.bind(null, client.id, f.id)} className="hidden group-hover:block">
                  <ConfirmButton message={`Excluir a pasta "${f.name}"? As imagens continuam no banco.`} label="Excluir pasta" className="text-slate-400 hover:text-red-600"><X className="h-3.5 w-3.5" /></ConfirmButton>
                </form>
              )}
            </div>
          ))}
        </nav>
        {canEdit && <FolderForm clientId={client.id} />}
      </aside>

      <div className="min-w-0 space-y-4">
        {canEdit && (
          <Card title="Enviar imagens e vídeos" description="A IA descreve cada imagem e gera tags de pessoas, produtos e ambientes para a busca e para a seleção automática nos designs.">
            <AssetUploadForm clientId={client.id} folders={folders} kinds={[{ value: "IMAGE", label: "Imagem" }, { value: "VIDEO", label: "Vídeo" }]} />
          </Card>
        )}

        <form action={base} className="flex gap-2">
          {sp.pasta && <input type="hidden" name="pasta" value={sp.pasta} />}
          {sp.fav && <input type="hidden" name="fav" value={sp.fav} />}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input name="q" defaultValue={q} placeholder="Buscar por título, descrição ou tag (ex.: mulher sorrindo, produto, cozinha)" className="input pl-9" />
          </div>
          <button className="btn-secondary">Buscar</button>
        </form>

        {editing && canEdit && (
          <Card title={`Editar: ${editing.title}`} actions={<Link href={link({ editar: undefined })} className="text-sm text-slate-500 hover:underline">Fechar</Link>}>
            <AssetEditForm clientId={client.id} asset={{ id: editing.id, title: editing.title, tags: editing.tags, folderId: editing.folderId }} folders={folders} />
          </Card>
        )}

        {assets.length === 0 ? (
          <EmptyState title={q ? "Nenhuma imagem encontrada" : "Nenhuma imagem ainda"} description={q ? "Tente outras palavras." : "Envie fotos de produtos, equipe, ambientes e bastidores do cliente."} />
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {assets.map((a) => (
              <AssetCard key={a.id} clientId={client.id} asset={a} canEdit={canEdit} editHref={link({ editar: a.id })} aiOn={isInternalAiEnabled()} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
