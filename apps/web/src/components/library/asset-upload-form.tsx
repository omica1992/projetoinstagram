"use client";

import { uploadAssetsAction } from "@/app/(app)/clientes/library-actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

export function AssetUploadForm({ clientId, kinds, folders = [], defaultKind }: {
  clientId: string;
  kinds: { value: string; label: string }[];
  folders?: { id: string; name: string }[];
  defaultKind?: string;
}) {
  const { state, pending, onSubmit, formRef } = useServerForm(uploadAssetsAction.bind(null, clientId), { resetOnSuccess: true });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3">
      <FormMessage state={state} />
      <div className="grid gap-3 md:grid-cols-3">
        {kinds.length > 1 ? (
          <div>
            <label className="label" htmlFor="up-kind">Tipo</label>
            <select id="up-kind" name="kind" defaultValue={defaultKind ?? kinds[0].value} className="input">
              {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </div>
        ) : (
          <input type="hidden" name="kind" value={kinds[0].value} />
        )}
        {folders.length > 0 && (
          <div>
            <label className="label" htmlFor="up-folder">Pasta</label>
            <select id="up-folder" name="folderId" className="input">
              <option value="">Sem pasta</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
        )}
        <div className={kinds.length > 1 || folders.length > 0 ? "" : "md:col-span-3"}>
          <label className="label" htmlFor="up-tags">Tags (opcional)</label>
          <input id="up-tags" name="tags" className="input" placeholder="produto, equipe, fachada" />
        </div>
      </div>
      <input type="file" name="files" multiple required className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-100" />
      <SubmitButton pending={pending} pendingText="Enviando…">Enviar</SubmitButton>
    </form>
  );
}
