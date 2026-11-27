"use client";

import { updateAssetAction } from "@/app/(app)/clientes/library-actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

export function AssetEditForm({ clientId, asset, folders }: {
  clientId: string;
  asset: { id: string; title: string; tags: string[]; folderId: string | null };
  folders: { id: string; name: string }[];
}) {
  const { state, pending, onSubmit } = useServerForm(updateAssetAction.bind(null, clientId, asset.id));
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <FormMessage state={state} />
      <div><label className="label" htmlFor="ed-title">Título</label><input id="ed-title" name="title" defaultValue={asset.title} required className="input" /></div>
      <div><label className="label" htmlFor="ed-tags">Tags</label><input id="ed-tags" name="tags" defaultValue={asset.tags.join(", ")} className="input" /></div>
      <div>
        <label className="label" htmlFor="ed-folder">Pasta</label>
        <select id="ed-folder" name="folderId" defaultValue={asset.folderId ?? ""} className="input">
          <option value="">Sem pasta</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </div>
      <SubmitButton pending={pending}>Salvar</SubmitButton>
    </form>
  );
}
