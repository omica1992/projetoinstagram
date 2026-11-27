import { isInternalAiEnabled } from "@mibia/ai";
import { prisma, type AssetKind } from "@mibia/db";
import { Card } from "@/components/ui";
import { AssetCard } from "@/components/library/asset-card";
import { AssetUploadForm } from "@/components/library/asset-upload-form";
import { AutoRefresh } from "@/components/library/auto-refresh";

export const VISUAL_KINDS: { value: AssetKind; label: string; hint: string }[] = [
  { value: "LOGO", label: "Logos e versões", hint: "Principal, horizontal, monocromática, negativa, ícone" },
  { value: "GRAPHIC_ELEMENT", label: "Elementos gráficos", hint: "Grafismos e formas da marca" },
  { value: "TEXTURE", label: "Texturas e padrões", hint: "" },
  { value: "ICON", label: "Ícones", hint: "" },
  { value: "FRAME", label: "Molduras", hint: "" },
  { value: "TEMPLATE", label: "Templates aprovados", hint: "Base para os designs gerados pela IA" },
  { value: "FONT", label: "Fontes", hint: "Arquivos .ttf, .otf, .woff — envie só fontes com licença de uso" },
  { value: "APPROVED_DESIGN", label: "Designs aprovados", hint: "Exemplos do que funciona para a marca" },
  { value: "REJECTED_DESIGN", label: "Designs rejeitados", hint: "Exemplos do que evitar" },
];

export async function VisualLibrary({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const assets = await prisma.asset.findMany({
    where: { clientId, kind: { in: VISUAL_KINDS.map((k) => k.value) } },
    orderBy: { createdAt: "desc" },
  });
  return (
    <div className="space-y-6">
      <AutoRefresh active={isInternalAiEnabled() && assets.some((a) => a.aiStatus === "PENDING")} />
      {canEdit && (
        <Card title="Biblioteca visual" description="Logos, elementos, templates e exemplos usados como diretriz pela IA na criação de designs.">
          <AssetUploadForm clientId={clientId} kinds={VISUAL_KINDS.map(({ value, label }) => ({ value, label }))} />
        </Card>
      )}
      {VISUAL_KINDS.map((k) => {
        const items = assets.filter((a) => a.kind === k.value);
        if (!items.length) return null;
        return (
          <section key={k.value}>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">{k.label} <span className="font-normal text-slate-400">· {items.length}</span></h3>
            {k.hint && <p className="mb-2 text-xs text-slate-500">{k.hint}</p>}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
              {items.map((a) => <AssetCard key={a.id} clientId={clientId} asset={a} canEdit={canEdit} aiOn={isInternalAiEnabled()} />)}
            </div>
          </section>
        );
      })}
      {!assets.length && !canEdit && <p className="text-sm text-slate-500">Nenhum item na biblioteca visual.</p>}
    </div>
  );
}
