"use client";

import { useState } from "react";
import { FORMAT_LABELS, FORMATS, OBJECTIVE_LABELS, OBJECTIVES, WEEKDAY_LABELS, type PlanConfig } from "@mibia/core/planning";

/** Campos da configuração do planejamento (seção 5.2). */
export function ConfigFields({ defaults }: { defaults: PlanConfig }) {
  const [funnel, setFunnel] = useState(defaults.funnel);
  const sum = funnel.top + funnel.middle + funnel.bottom;
  const text = (name: keyof PlanConfig, label: string, placeholder?: string, rows = 2) => (
    <div>
      <label className="label" htmlFor={`cfg-${name}`}>{label}</label>
      <textarea id={`cfg-${name}`} name={name} rows={rows} defaultValue={(defaults[name] as string | undefined) ?? ""} placeholder={placeholder} className="input" />
    </div>
  );
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="cfg-frequency">Publicações no mês</label>
          <input id="cfg-frequency" name="frequency" type="number" min={1} max={60} defaultValue={defaults.frequency} required className="input" />
        </div>
        <fieldset className="sm:col-span-2">
          <legend className="label">Dias para publicar</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_LABELS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-sm">
                <input type="checkbox" name="weekdays" value={i} defaultChecked={defaults.weekdays.includes(i)} /> {d}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <fieldset>
        <legend className="label">Formatos</legend>
        <div className="flex flex-wrap gap-2">
          {FORMATS.map((f) => (
            <label key={f} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-sm">
              <input type="checkbox" name="formats" value={f} defaultChecked={defaults.formats.includes(f)} /> {FORMAT_LABELS[f]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Objetivos</legend>
        <div className="flex flex-wrap gap-2">
          {OBJECTIVES.map((o) => (
            <label key={o} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-sm">
              <input type="checkbox" name="objectives" value={o} defaultChecked={defaults.objectives.includes(o)} /> {OBJECTIVE_LABELS[o]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Funil (%)</legend>
        <div className="flex flex-wrap items-center gap-3">
          {([["top", "Topo"], ["middle", "Meio"], ["bottom", "Fundo"]] as const).map(([k, l]) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              {l}
              <input
                name={`funnel${k[0].toUpperCase()}${k.slice(1)}`}
                type="number" min={0} max={100} value={funnel[k]}
                onChange={(e) => setFunnel((f) => ({ ...f, [k]: Number(e.target.value) || 0 }))}
                className="input w-20"
              />
            </label>
          ))}
          <span className={`text-sm ${sum === 100 ? "text-emerald-600" : "text-red-600"}`}>Total: {sum}%</span>
        </div>
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        {text("audience", "Público / persona foco", "Deixe vazio para usar o público do cliente")}
        {text("themes", "Temas que devem ser abordados", "Um por linha")}
        {text("campaigns", "Campanhas, ofertas e lançamentos", "Ex.: Natal dia 15, combo de cafés")}
        {text("cta", "CTA esperado", "Ex.: pedir pelo WhatsApp")}
        {text("toneOfVoice", "Ajuste de tom de voz", "Só se for diferente do cadastrado")}
        {text("restrictions", "Restrições deste mês", "Temas e abordagens proibidas")}
      </div>
      {text("notes", "Orientações complementares", "Qualquer informação extra para a IA considerar", 3)}
    </div>
  );
}
