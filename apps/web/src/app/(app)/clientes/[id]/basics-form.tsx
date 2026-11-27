"use client";

import { updateClientBasicsAction } from "../actions";
import { useServerForm } from "@/components/use-server-form";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";

export function BasicsForm({ clientId, canEdit, defaults }: {
  clientId: string; canEdit: boolean;
  defaults: { name: string; segment: string; contractedPostsPerMonth: number | string; status: string };
}) {
  const { state, pending, onSubmit } = useServerForm(updateClientBasicsAction.bind(null, clientId));
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <FormMessage state={state} />
      <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="name">Nome da empresa</label><input id="name" name="name" defaultValue={defaults.name} required className="input" /></div>
        <div><label className="label" htmlFor="segment">Segmento</label><input id="segment" name="segment" defaultValue={defaults.segment} className="input" /></div>
        <div><label className="label" htmlFor="contractedPostsPerMonth">Publicações/mês contratadas</label><input id="contractedPostsPerMonth" name="contractedPostsPerMonth" type="number" min={0} defaultValue={defaults.contractedPostsPerMonth} className="input" /></div>
        <div>
          <label className="label" htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={defaults.status} className="input">
            <option value="ACTIVE">Ativo</option><option value="PAUSED">Pausado</option><option value="ARCHIVED">Arquivado</option>
          </select>
        </div>
      </fieldset>
      {canEdit && <SubmitButton pending={pending}>Salvar</SubmitButton>}
    </form>
  );
}
