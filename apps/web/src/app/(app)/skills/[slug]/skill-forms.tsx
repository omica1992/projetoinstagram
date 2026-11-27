"use client";

import { createVersionAction, testSkillAction, type SkillTestState } from "../actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";
import { formatUsd } from "@/lib/utils";

export interface VersionDefaults {
  description: string; expertise: string; methodology: string; outputFormat: string; examples: string;
  qualityCriteria: string[]; constraints: string[]; validationRules: string[]; allowedTools: string[]; requiredContext: string[]; defaultModelTier: string;
}

const CONTEXT_LABELS: Record<string, string> = {
  profile: "Perfil", brand: "Identidade visual", preferences: "Preferências", history: "Histórico", plans: "Planejamentos", references: "Referências",
  assets: "Banco de imagens", competitors: "Concorrentes", trends: "Tendências", metrics: "Métricas", documents: "Documentos",
};

export function VersionForm({ slug, defaults }: { slug: string; defaults: VersionDefaults }) {
  const { state, pending, onSubmit } = useServerForm(createVersionAction.bind(null, slug));
  const area = (name: keyof VersionDefaults, label: string, rows: number, hint?: string) => {
    const v = defaults[name];
    return (
      <div>
        <label className="label" htmlFor={`v-${name}`}>{label}</label>
        <textarea id={`v-${name}`} name={name} rows={rows} defaultValue={Array.isArray(v) ? v.join("\n") : v} className="input font-mono text-xs" />
        {hint && <p className="hint">{hint}</p>}
      </div>
    );
  };
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {area("description", "1. Finalidade", 2)}
      {area("expertise", "2. Especialidade", 2)}
      <fieldset>
        <legend className="label">3. Contexto que a Skill consulta</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(CONTEXT_LABELS).map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-xs"><input type="checkbox" name="requiredContext" value={k} defaultChecked={defaults.requiredContext.includes(k)} /> {l}</label>
          ))}
        </div>
      </fieldset>
      {area("methodology", "4. Metodologia (Markdown)", 10)}
      <div className="grid gap-4 md:grid-cols-2">
        {area("qualityCriteria", "5. Critérios de qualidade", 5, "Um por linha")}
        {area("constraints", "6. Restrições", 5, "Uma por linha")}
      </div>
      {area("outputFormat", "7. Formato de saída", 2)}
      <div className="grid gap-4 md:grid-cols-2">
        {area("allowedTools", "8. Ferramentas", 4, "Uma por linha")}
        {area("validationRules", "10. Critérios de validação", 4, "Um por linha")}
      </div>
      {area("examples", "9. Exemplos de entrada e saída", 6)}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="v-tier">Modelo padrão</label>
          <select id="v-tier" name="defaultModelTier" defaultValue={defaults.defaultModelTier} className="input">
            <option value="ADVANCED">Avançado (Opus)</option><option value="STANDARD">Intermediário (Sonnet)</option><option value="FAST">Rápido (Haiku)</option>
          </select>
        </div>
        <div><label className="label" htmlFor="v-note">O que mudou nesta versão?</label><input id="v-note" name="changeNote" required className="input" /></div>
      </div>
      <FormMessage state={state} />
      <SubmitButton pending={pending}>Criar nova versão (rascunho)</SubmitButton>
    </form>
  );
}

export function TestForm({ slug, clients, versions, defaultVersionId }: {
  slug: string; clients: { id: string; name: string }[]; versions: { id: string; label: string }[]; defaultVersionId: string;
}) {
  const { state, pending, onSubmit } = useServerForm<SkillTestState>(testSkillAction.bind(null, slug));
  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="t-client">Cliente</label>
            <select id="t-client" name="clientId" required className="input">{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
          <div>
            <label className="label" htmlFor="t-version">Versão a testar</label>
            <select id="t-version" name="versionId" defaultValue={defaultVersionId} className="input">{versions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
          </div>
        </div>
        <div><label className="label" htmlFor="t-prompt">Pedido de teste</label><textarea id="t-prompt" name="prompt" rows={3} required className="input" placeholder="Ex.: crie a legenda de um post sobre o combo de café da manhã" /></div>
        {state.error && <FormMessage state={state} />}
        <SubmitButton pending={pending} pendingText="Rodando…">Testar lado a lado</SubmitButton>
      </form>
      {state.results && (
        <div className={`grid gap-3 ${state.results.length > 1 ? "md:grid-cols-2" : ""}`}>
          {state.results.map((r) => (
            <div key={r.label} className="rounded-md border border-slate-200 p-3">
              <p className="mb-2 text-sm font-semibold">{r.label} <span className="font-normal text-slate-500">· {r.mocked ? "simulado" : formatUsd(r.costUsd)}</span></p>
              <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700">{r.output}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
