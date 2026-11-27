"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { updateBrandAction } from "../../actions";
import { useServerForm } from "@/components/use-server-form";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";

export interface BrandColor { name: string; hex: string; role: "primary" | "secondary" | "accent" | "neutral" }

const ROLE_LABEL = { primary: "Primária", secondary: "Secundária", accent: "Destaque", neutral: "Neutra" };

function rgb(hex: string) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return "";
  const n = parseInt(hex.slice(1), 16);
  return `RGB ${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export function BrandForm({ clientId, canEdit, defaults }: {
  clientId: string; canEdit: boolean;
  defaults: { colors: BrandColor[]; primaryFont: string; secondaryFont: string; graphicStyle: string; photographicStyle: string; visualGuidelines: string };
}) {
  const { state, pending, onSubmit } = useServerForm(updateBrandAction.bind(null, clientId));
  const [colors, setColors] = useState<BrandColor[]>(defaults.colors.length ? defaults.colors : [{ name: "", hex: "#000000", role: "primary" }]);
  const update = (i: number, patch: Partial<BrandColor>) => setColors((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <fieldset disabled={!canEdit} className="space-y-6">
        <section className="card">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold">Paleta de cores</h2>
            <p className="text-sm text-slate-500">Aplicada automaticamente nos designs gerados pela IA (Fase 2).</p>
          </div>
          <div className="space-y-3 p-5">
            {colors.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3">
                <input type="color" aria-label="Cor" value={/^#[0-9a-fA-F]{6}$/.test(c.hex) ? c.hex : "#000000"} onChange={(e) => update(i, { hex: e.target.value.toUpperCase() })} className="h-10 w-12 cursor-pointer rounded border border-slate-300" />
                <input name="colorHex" value={c.hex} onChange={(e) => update(i, { hex: e.target.value })} className="input w-28 font-mono" placeholder="#RRGGBB" />
                <input name="colorName" value={c.name} onChange={(e) => update(i, { name: e.target.value })} className="input w-40" placeholder="Nome (ex.: Azul)" />
                <select name="colorRole" value={c.role} onChange={(e) => update(i, { role: e.target.value as BrandColor["role"] })} className="input w-36">
                  {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <span className="w-36 text-xs tabular-nums text-slate-500">{rgb(c.hex)}</span>
                {canEdit && (
                  <button type="button" onClick={() => setColors((cs) => cs.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600" aria-label="Remover cor"><Trash2 className="h-4 w-4" /></button>
                )}
              </div>
            ))}
            {canEdit && (
              <button type="button" onClick={() => setColors((cs) => [...cs, { name: "", hex: "#000000", role: "secondary" }])} className="btn-secondary"><Plus className="h-4 w-4" /> Adicionar cor</button>
            )}
          </div>
        </section>

        <section className="card">
          <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-semibold">Tipografia e estilo</h2></div>
          <div className="grid gap-4 p-5 md:grid-cols-2">
            <div><label className="label" htmlFor="primaryFont">Tipografia principal</label><input id="primaryFont" name="primaryFont" defaultValue={defaults.primaryFont} className="input" placeholder="Ex.: Montserrat" /></div>
            <div><label className="label" htmlFor="secondaryFont">Tipografia secundária</label><input id="secondaryFont" name="secondaryFont" defaultValue={defaults.secondaryFont} className="input" placeholder="Ex.: Inter" /></div>
            <div className="md:col-span-2"><label className="label" htmlFor="graphicStyle">Estilo gráfico</label><textarea id="graphicStyle" name="graphicStyle" rows={2} defaultValue={defaults.graphicStyle} className="input" placeholder="Elementos, texturas, grafismos, molduras…" /></div>
            <div className="md:col-span-2"><label className="label" htmlFor="photographicStyle">Estilo fotográfico</label><textarea id="photographicStyle" name="photographicStyle" rows={2} defaultValue={defaults.photographicStyle} className="input" /></div>
            <div className="md:col-span-2">
              <label className="label" htmlFor="visualGuidelines">Diretrizes visuais</label>
              <textarea id="visualGuidelines" name="visualGuidelines" rows={4} defaultValue={defaults.visualGuidelines} className="input" />
              <p className="hint">Regras de composição e o que evitar. A análise de referências com IA (Fase 2) acrescenta diretrizes aqui.</p>
            </div>
          </div>
        </section>
      </fieldset>
      <p className="text-sm text-slate-500">Logos, elementos gráficos, templates e banco de imagens chegam na próxima entrega (Fase 1 · etapa 2).</p>
      {canEdit && (
        <div className="flex items-center gap-4"><SubmitButton pending={pending}>Salvar identidade visual</SubmitButton><div className="flex-1"><FormMessage state={state} /></div></div>
      )}
    </form>
  );
}
