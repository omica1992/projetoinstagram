import { FileType, Film, RefreshCw, Star, Trash2 } from "lucide-react";
import { formatBytes, formatDate } from "@/lib/utils";
import { Badge } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import { deleteAssetAction, retagAssetAction, toggleFavoriteAction } from "@/app/(app)/clientes/library-actions";

export interface AssetCardData {
  id: string; kind: string; title: string; fileKey: string; mimeType: string; sizeBytes: number; width: number | null; height: number | null;
  tags: string[]; aiTags: string[]; aiDescription: string | null; aiStatus: string; favorite: boolean; usageCount: number; createdAt: Date;
}

export function AssetCard({ clientId, asset, canEdit, editHref, aiOn = true }: { clientId: string; asset: AssetCardData; canEdit: boolean; editHref?: string; aiOn?: boolean }) {
  const isImage = asset.mimeType.startsWith("image/");
  const src = `/api/files/${asset.fileKey}`;
  return (
    <div className="card flex flex-col overflow-hidden">
      <a href={src} target="_blank" rel="noreferrer" className="relative block aspect-square bg-slate-100">
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={asset.aiDescription ?? asset.title} loading="lazy" className={asset.kind === "IMAGE" ? "h-full w-full object-cover" : "h-full w-full object-contain p-3"} />
        ) : (
          <div className="flex h-full items-center justify-center text-slate-400">
            {asset.mimeType.startsWith("video/") ? <Film className="h-10 w-10" /> : <FileType className="h-10 w-10" />}
          </div>
        )}
        {asset.aiStatus === "PENDING" && <span className="absolute left-2 top-2"><Badge tone="blue">{aiOn ? "IA analisando…" : "Aguardando o Claude"}</Badge></span>}
        {asset.aiStatus === "ERROR" && <span className="absolute left-2 top-2"><Badge tone="red">Falha na análise</Badge></span>}
      </a>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 truncate text-sm font-medium" title={asset.title}>{asset.title}</p>
          {canEdit ? (
            <form action={toggleFavoriteAction.bind(null, clientId, asset.id)}>
              <button aria-label={asset.favorite ? "Remover dos favoritos" : "Marcar como favorita"} title="Favorita">
                <Star className={`h-4 w-4 ${asset.favorite ? "fill-amber-400 text-amber-400" : "text-slate-300 hover:text-amber-400"}`} />
              </button>
            </form>
          ) : asset.favorite && <Star className="h-4 w-4 fill-amber-400 text-amber-400" />}
        </div>
        {asset.aiDescription && <p className="line-clamp-2 text-xs text-slate-500">{asset.aiDescription}</p>}
        <div className="flex flex-wrap gap-1">
          {asset.tags.map((t) => <span key={"m" + t} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{t}</span>)}
          {asset.aiTags.filter((t) => !asset.tags.includes(t)).slice(0, 8).map((t) => (
            <span key={"a" + t} className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] text-brand-700" title="Tag gerada pela IA">{t}</span>
          ))}
        </div>
        <p className="mt-auto text-[11px] text-slate-400">
          {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ""}{formatBytes(asset.sizeBytes)} · {formatDate(asset.createdAt)}
          {asset.usageCount > 0 && ` · usada ${asset.usageCount}x`}
        </p>
        {canEdit && (
          <div className="flex items-center gap-3 border-t border-slate-100 pt-2 text-xs">
            {editHref && <a href={editHref} className="text-slate-600 hover:text-brand-700">Editar</a>}
            {aiOn && isImage && asset.aiStatus !== "PENDING" && asset.aiStatus !== "SKIPPED" && (
              <form action={retagAssetAction.bind(null, clientId, asset.id)}>
                <button className="flex items-center gap-1 text-slate-600 hover:text-brand-700"><RefreshCw className="h-3 w-3" /> Reanalisar</button>
              </form>
            )}
            <form action={deleteAssetAction.bind(null, clientId, asset.id)} className="ml-auto">
              <ConfirmButton message={`Excluir "${asset.title}"?`} label="Excluir" className="text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></ConfirmButton>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
