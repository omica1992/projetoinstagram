"use client";

import type { PlanConfig } from "@mibia/core/planning";
import { createPlanAction } from "../actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";
import { ConfigFields } from "./config-fields";

export function CreatePlanForm({ clients, defaultClientId, defaultPeriod, defaults, aiOn }: {
  clients: { id: string; name: string }[]; defaultClientId?: string; defaultPeriod: string; defaults: PlanConfig; aiOn: boolean;
}) {
  const { state, pending, onSubmit } = useServerForm(createPlanAction);
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="clientId">Cliente</label>
            <select id="clientId" name="clientId" defaultValue={defaultClientId ?? ""} required className="input">
              <option value="" disabled>Escolha…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="period">Mês</label>
            <input id="period" name="period" type="month" defaultValue={defaultPeriod} required className="input" />
          </div>
        </div>
      </div>
      <div className="card p-5"><ConfigFields defaults={defaults} /></div>
      <input type="hidden" name="generate" value={aiOn ? "1" : "0"} />
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingText="Criando…">{aiOn ? "Criar e gerar com IA" : "Criar planejamento"}</SubmitButton>
      {!aiOn && <p className="text-sm text-slate-500">Depois de criar, peça ao Claude: “crie as pautas deste planejamento”. Ele usa esta configuração.</p>}
    </form>
  );
}
