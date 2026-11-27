"use client";

import { CONTENT_TYPE_LABELS, CONTENT_TYPES, FORMAT_LABELS, FORMATS, FUNNEL_LABELS, FUNNEL_STAGES, OBJECTIVE_LABELS, OBJECTIVES } from "@mibia/core/planning";
import { regenerateFieldsAction, updateItemAction } from "../actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

export interface ItemData {
  id: string; title: string; theme: string; date: string; format: string; objective: string; funnelStage: string; contentType: string;
  audience: string; hook: string; approach: string; centralMessage: string; cta: string; rationale: string; outline: string[];
}

const LONG: [keyof ItemData, string][] = [
  ["hook", "Gancho principal"], ["approach", "Abordagem criativa"], ["centralMessage", "Mensagem central"], ["cta", "CTA"],
  ["audience", "Público-alvo"], ["rationale", "Justificativa estratégica"],
];

export function ItemEditForm({ planId, item, readOnly }: { planId: string; item: ItemData; readOnly: boolean }) {
  const { state, pending, onSubmit } = useServerForm(updateItemAction.bind(null, planId, item.id));
  const select = (name: keyof ItemData, label: string, options: readonly string[], labels: Record<string, string>) => (
    <div>
      <label className="label" htmlFor={`it-${name}`}>{label}</label>
      <select id={`it-${name}`} name={name} defaultValue={item[name] as string} className="input">
        {options.map((o) => <option key={o} value={o}>{labels[o]}</option>)}
      </select>
    </div>
  );
  return (
    <form key={item.id + item.title + item.hook} onSubmit={onSubmit} className="space-y-4">
      <fieldset disabled={readOnly} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label" htmlFor="it-title">Título interno</label><input id="it-title" name="title" defaultValue={item.title} className="input" /></div>
          <div><label className="label" htmlFor="it-theme">Tema</label><input id="it-theme" name="theme" defaultValue={item.theme} className="input" /></div>
          <div><label className="label" htmlFor="it-date">Data</label><input id="it-date" name="date" type="date" defaultValue={item.date} className="input" /></div>
          {select("format", "Formato", FORMATS, FORMAT_LABELS)}
          {select("funnelStage", "Funil", FUNNEL_STAGES, FUNNEL_LABELS)}
          {select("objective", "Objetivo", OBJECTIVES, OBJECTIVE_LABELS)}
          {select("contentType", "Tipo de conteúdo", CONTENT_TYPES, CONTENT_TYPE_LABELS)}
        </div>
        {LONG.map(([name, label]) => (
          <div key={name}><label className="label" htmlFor={`it-${name}`}>{label}</label><textarea id={`it-${name}`} name={name} rows={2} defaultValue={item[name] as string} className="input" /></div>
        ))}
        <div>
          <label className="label" htmlFor="it-outline">Estrutura (slides, cenas ou telas — uma por linha)</label>
          <textarea id="it-outline" name="outline" rows={5} defaultValue={item.outline.join("\n")} className="input" />
        </div>
      </fieldset>
      {!readOnly && <div className="flex items-center gap-3"><SubmitButton pending={pending}>Salvar pauta</SubmitButton><div className="flex-1"><FormMessage state={state} /></div></div>}
    </form>
  );
}

export function RegenerateForm({ planId, itemId, fields }: { planId: string; itemId: string; fields: { value: string; label: string }[] }) {
  const { state, pending, onSubmit } = useServerForm(regenerateFieldsAction.bind(null, planId, itemId));
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <p className="text-sm text-slate-600">Marque o que a IA deve reescrever. O resto da pauta é preservado.</p>
      <div className="flex flex-wrap gap-2">
        {fields.map((f) => (
          <label key={f.value} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-xs"><input type="checkbox" name="fields" value={f.value} /> {f.label}</label>
        ))}
      </div>
      <input name="instruction" className="input" placeholder="Orientação opcional (ex.: mais bem-humorado, foco em quem trabalha perto)" />
      <FormMessage state={state} />
      <SubmitButton pending={pending} variant="secondary" pendingText="A IA está reescrevendo…">Regenerar com IA</SubmitButton>
    </form>
  );
}
