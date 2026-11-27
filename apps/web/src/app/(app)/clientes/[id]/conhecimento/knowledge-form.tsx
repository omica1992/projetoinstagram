"use client";

import { updateProfileAction } from "../../actions";
import { useServerForm } from "@/components/use-server-form";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";

type Defaults = Record<
  | "businessDescription" | "productsServices" | "differentiators" | "region" | "website" | "marketingGoals"
  | "positioning" | "targetAudience" | "personas" | "toneOfVoice" | "language" | "recommendedWords"
  | "forbiddenWords" | "communicationRestrictions" | "objections" | "currentOffers" | "mainCompetitors",
  string
>;

const SECTIONS: { title: string; description: string; fields: { name: keyof Defaults; label: string; hint?: string; rows?: number; input?: boolean }[] }[] = [
  {
    title: "Negócio",
    description: "O que a empresa faz e por que é diferente.",
    fields: [
      { name: "businessDescription", label: "Descrição do negócio", rows: 4 },
      { name: "productsServices", label: "Produtos e serviços", rows: 4 },
      { name: "differentiators", label: "Diferenciais competitivos", rows: 3 },
      { name: "region", label: "Região de atuação", input: true },
      { name: "website", label: "Site e redes sociais", hint: "Um link por linha.", rows: 2 },
    ],
  },
  {
    title: "Estratégia",
    description: "Para onde o marketing deve levar o cliente.",
    fields: [
      { name: "marketingGoals", label: "Objetivos de marketing", rows: 3 },
      { name: "positioning", label: "Posicionamento", rows: 2 },
      { name: "currentOffers", label: "Ofertas e campanhas vigentes", rows: 3 },
      { name: "mainCompetitors", label: "Principais concorrentes", rows: 2 },
    ],
  },
  {
    title: "Público",
    description: "Para quem falamos.",
    fields: [
      { name: "targetAudience", label: "Público-alvo", rows: 3 },
      { name: "personas", label: "Personas", hint: "Uma por linha, no formato: Nome | descrição, dores e desejos.", rows: 4 },
      { name: "objections", label: "Principais objeções dos clientes", rows: 3 },
    ],
  },
  {
    title: "Comunicação",
    description: "Como a marca fala — a IA segue estas regras à risca.",
    fields: [
      { name: "toneOfVoice", label: "Tom de voz", rows: 2 },
      { name: "language", label: "Linguagem utilizada", hint: "Ex.: informal, usa \"você\", evita gírias.", rows: 2 },
      { name: "recommendedWords", label: "Palavras recomendadas", hint: "Uma por linha ou separadas por vírgula.", rows: 3 },
      { name: "forbiddenWords", label: "Palavras e abordagens proibidas", hint: "A IA nunca usará estes termos.", rows: 3 },
      { name: "communicationRestrictions", label: "Restrições de comunicação", rows: 3 },
    ],
  },
];

export function KnowledgeForm({ clientId, canEdit, defaults }: { clientId: string; canEdit: boolean; defaults: Defaults }) {
  const { state, pending, onSubmit } = useServerForm(updateProfileAction.bind(null, clientId));
  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <fieldset disabled={!canEdit} className="space-y-6">
        {SECTIONS.map((s) => (
          <section key={s.title} className="card">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="font-semibold">{s.title}</h2>
              <p className="text-sm text-slate-500">{s.description}</p>
            </div>
            <div className="grid gap-4 p-5 md:grid-cols-2">
              {s.fields.map((f) => (
                <div key={f.name} className={f.input ? "" : "md:col-span-2"}>
                  <label className="label" htmlFor={f.name}>{f.label}</label>
                  {f.input ? (
                    <input id={f.name} name={f.name} defaultValue={defaults[f.name]} className="input" />
                  ) : (
                    <textarea id={f.name} name={f.name} rows={f.rows ?? 3} defaultValue={defaults[f.name]} className="input" />
                  )}
                  {f.hint && <p className="hint">{f.hint}</p>}
                </div>
              ))}
            </div>
          </section>
        ))}
      </fieldset>
      {canEdit && (
        <div className="sticky bottom-0 -mx-1 flex items-center gap-4 border-t border-slate-200 bg-slate-50/95 px-1 py-3 backdrop-blur">
          <SubmitButton pending={pending}>Salvar base de conhecimento</SubmitButton>
          <div className="flex-1"><FormMessage state={state} /></div>
        </div>
      )}
    </form>
  );
}
