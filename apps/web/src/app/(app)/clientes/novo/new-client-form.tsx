"use client";

import { createClientAction } from "../actions";
import { useServerForm } from "@/components/use-server-form";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";

export function NewClientForm() {
  const { state, pending, onSubmit } = useServerForm(createClientAction);
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <FormMessage state={state} />
      <div><label className="label" htmlFor="name">Nome da empresa *</label><input id="name" name="name" required className="input" /></div>
      <div><label className="label" htmlFor="segment">Segmento</label><input id="segment" name="segment" className="input" placeholder="Ex.: clínica odontológica, varejo de moda" /></div>
      <div>
        <label className="label" htmlFor="contractedPostsPerMonth">Publicações contratadas por mês</label>
        <input id="contractedPostsPerMonth" name="contractedPostsPerMonth" type="number" min={0} className="input w-32" />
        <p className="hint">Usado nos alertas de frequência abaixo da contratada.</p>
      </div>
      <SubmitButton pending={pending} pendingText="Criando…">Criar e preencher base de conhecimento</SubmitButton>
    </form>
  );
}
