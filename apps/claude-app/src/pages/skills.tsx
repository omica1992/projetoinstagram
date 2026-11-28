import { useApp } from "../app";
import { activeVersion, testSkill } from "../lib/ai";
import { audit, clean, now } from "../lib/data";
import { loadKnowledge } from "../lib/knowledge";
import type { Skill, SkillVersion } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { Badge, Button, Card, ConfirmButton, Empty, Field, fmtDateTime, Loading, Notice, toast } from "../ui/kit";

const { useState } = React;

const GROUPS: { key: Skill["group"]; label: string }[] = [
  { key: "STRATEGY", label: "Estratégia e planejamento" }, { key: "CREATION", label: "Criação de conteúdo" },
  { key: "VISUAL", label: "Produção visual e audiovisual" }, { key: "QUALITY", label: "Qualidade e performance" },
];
const TIER = { ADVANCED: "Avançado", STANDARD: "Intermediário", FAST: "Rápido" };
const CONTEXT = { profile: "Perfil", brand: "Identidade", preferences: "Aprendizados", history: "Histórico", plans: "Planejamentos", references: "Referências", assets: "Imagens", competitors: "Concorrentes", trends: "Tendências", metrics: "Métricas", documents: "Documentos" } as Record<string, string>;

export function SkillsPage() {
  const { skills, go } = useApp();
  if (skills.loading) return <Loading stale={skills.stale} />;
  return (
    <div className="stack">
      <div className="page-head"><div><h1>Skills</h1><p className="muted">Especialistas que o Claude combina conforme a tarefa. Cada edição vira uma nova versão.</p></div></div>
      {skills.data.length === 0 ? <Empty title="Nenhuma Skill carregada">As 15 Skills iniciais são carregadas pelo responsável pela plataforma.</Empty> : GROUPS.map((g) => (
        <section key={g.key} className="stack-sm">
          <h2 className="eyebrow">{g.label}</h2>
          <div className="grid-3">
            {skills.data.filter((s) => s.group === g.key).map((s) => {
              const v = activeVersion(s) ?? s.versions[s.versions.length - 1];
              return (
                <button key={s.id} className="card card-pad skill-card" onClick={() => go("skill-" + s.slug)}>
                  <div className="row between"><strong>{s.name}</strong>{s.active ? <Badge tone="good">ativa</Badge> : <Badge>desativada</Badge>}</div>
                  <p className="small muted clamp2">{v?.description}</p>
                  <p className="tiny muted">{s.activeVersion ? `v${s.activeVersion}` : "nova · ainda não publicada"} · modelo {v ? TIER[v.modelTier] : "—"}{s.versions.some((x) => x.status === "DRAFT") ? " · rascunho pendente" : ""}</p>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function SkillDetail({ slug }: { slug: string }) {
  const { p, skills, clients, contents, go } = useApp();
  const skill = skills.data.find((s) => s.slug === slug);
  const [shownN, setShownN] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  if (skills.loading) return <Loading stale={skills.stale} />;
  if (!skill) return <Empty title="Skill não encontrada" action={<Button onClick={() => go("skills")}>Voltar</Button>} />;
  // Skill nova (só rascunho) ainda não tem versão ativa: mostra a mais recente
  const v = skill.versions.find((x) => x.version === (shownN ?? skill.activeVersion)) ?? activeVersion(skill) ?? skill.versions[skill.versions.length - 1];
  const ref = p.db!.doc(`skills/${skill.id}`);
  const admin = p.canAdmin;

  async function publish(n: number) {
    try {
      await ref.update(clean({ activeVersion: n, versions: skill!.versions.map((x) => ({ ...x, status: x.version === n ? "PUBLISHED" : x.status === "PUBLISHED" ? "RETIRED" : x.status })) }));
      await audit(p.db, p.userId, "skill.publish", "Skill", `${skill!.name}: v${n} publicada`, { entityId: skill!.id });
      toast.ok(`v${n} publicada.`);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  const List = ({ xs }: { xs: string[] }) => <ul className="list small">{xs.map((x) => <li key={x}>{x}</li>)}</ul>;
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <a href="#skills" className="back" onClick={(e) => { e.preventDefault(); go("skills"); }}>← Skills</a>
          <h1>{skill.name} <Badge tone="accent">v{v.version}{v.version === skill.activeVersion ? " · ativa" : ` · ${v.status === "DRAFT" ? "rascunho" : "anterior"}`}</Badge></h1>
          <p className="muted">{v.description}</p>
        </div>
        {admin && <ConfirmButton label={skill.active ? "Desativar" : "Reativar"} question={skill.active ? "O Claude deixa de usar esta Skill. Continuar?" : "Reativar?"} confirmLabel="Confirmar"
          onConfirm={async () => { await ref.update({ active: !skill.active }); await audit(p.db, p.userId, "skill.toggle", "Skill", `${skill.name} ${skill.active ? "desativada" : "reativada"}`, { entityId: skill.id }); }} />}
      </div>
      {!admin && <Notice>Só Editores da página podem editar e publicar Skills.</Notice>}
      <div className="split">
        <div className="stack grow-min">
          {editing ? <VersionEditor skill={skill} base={v} onDone={() => setEditing(false)} /> : (
            <>
              <Card title="Especialidade"><p>{v.expertise}</p></Card>
              <Card title="Metodologia"><div className="pre">{v.methodology}</div></Card>
              <div className="grid-2"><Card title="Critérios de qualidade"><List xs={v.qualityCriteria} /></Card><Card title="Restrições"><List xs={v.constraints} /></Card></div>
              <Card title="Formato de saída"><code className="code">{v.outputFormat}</code></Card>
              <Card title="Exemplos"><div className="pre small">{v.examples}</div></Card>
              {admin && <div className="row"><Button variant="primary" onClick={() => setEditing(true)}>Editar (cria nova versão)</Button></div>}
            </>
          )}
          {p.sample && p.canWrite && clients.data.length > 0 && <SkillTester skill={skill} onPick={(n) => setShownN(n)} loadK={(id) => loadKnowledge(p.db!, clients.data.find((c) => c.id === id)!, contents.data)} />}
        </div>
        <div className="side stack">
          <Card title="Versões">
            <ul className="plain-list small">
              {[...skill.versions].reverse().map((x) => (
                <li key={x.version}>
                  <div className="row between">
                    <button className="link" onClick={() => setShownN(x.version)}>v{x.version}</button>
                    <Badge tone={x.version === skill.activeVersion ? "good" : x.status === "DRAFT" ? "warn" : "neutral"}>{x.version === skill.activeVersion ? "ativa" : x.status === "DRAFT" ? "rascunho" : "anterior"}</Badge>
                  </div>
                  <p className="tiny muted">{x.note} · {fmtDateTime(x.at)}</p>
                  {admin && x.version !== skill.activeVersion && <ConfirmButton small label={x.status === "DRAFT" ? "Publicar" : "Voltar para esta"} question={`Usar a v${x.version} em todas as tarefas?`} confirmLabel="Publicar" onConfirm={() => publish(x.version)} />}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Contexto consultado"><div className="chips">{v.requiredContext.map((c) => <span key={c} className="chip">{CONTEXT[c] ?? c}</span>)}</div></Card>
          <Card title="Critérios de validação"><List xs={v.validationRules} /></Card>
        </div>
      </div>
    </div>
  );
}

function VersionEditor({ skill, base, onDone }: { skill: Skill; base: SkillVersion; onDone: () => void }) {
  const { p } = useApp();
  const [f, setF] = useState({
    description: base.description, expertise: base.expertise, methodology: base.methodology, outputFormat: base.outputFormat, examples: base.examples,
    qualityCriteria: base.qualityCriteria.join("\n"), constraints: base.constraints.join("\n"), validationRules: base.validationRules.join("\n"), modelTier: base.modelTier, note: "",
  });
  const [busy, setBusy] = useState(false);
  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  async function save() {
    if (f.methodology.trim().length < 30) return toast.err("A metodologia precisa de mais detalhes.");
    if (!lines(f.qualityCriteria).length || !lines(f.constraints).length) return toast.err("Inclua ao menos um critério de qualidade e uma restrição.");
    if (f.note.trim().length < 3) return toast.err("Diga o que mudou nesta versão.");
    setBusy(true);
    try {
      const n = Math.max(...skill.versions.map((x) => x.version)) + 1;
      const v: SkillVersion = {
        ...base, version: n, status: "DRAFT", note: f.note.trim(), at: now(), by: p.userId, description: f.description.trim(), expertise: f.expertise.trim(),
        methodology: f.methodology.trim(), outputFormat: f.outputFormat.trim(), examples: f.examples.trim(), qualityCriteria: lines(f.qualityCriteria),
        constraints: lines(f.constraints), validationRules: lines(f.validationRules), modelTier: f.modelTier,
      };
      await p.db!.doc(`skills/${skill.id}`).update(clean({ versions: [...skill.versions, v] }));
      await audit(p.db, p.userId, "skill.version", "Skill", `${skill.name}: v${n} criada (${v.note})`, { entityId: skill.id });
      toast.ok(`v${n} criada como rascunho. Teste antes de publicar.`);
      onDone();
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  const ta = (k: keyof typeof f, label: string, rows: number, hint?: string) => (
    <Field label={label} id={"sv-" + k} hint={hint}><textarea id={"sv-" + k} rows={rows} className="input mono small" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
  );
  return (
    <Card title="Nova versão">
      <div className="stack">
        {ta("description", "Finalidade", 2)}{ta("expertise", "Especialidade", 2)}{ta("methodology", "Metodologia", 10)}
        <div className="grid-2">{ta("qualityCriteria", "Critérios de qualidade", 5, "Um por linha")}{ta("constraints", "Restrições", 5, "Uma por linha")}</div>
        {ta("outputFormat", "Formato de saída", 2)}{ta("examples", "Exemplos", 5)}{ta("validationRules", "Critérios de validação", 3, "Um por linha")}
        <div className="grid-2">
          <Field label="Modelo" id="sv-tier"><select id="sv-tier" className="input" value={f.modelTier} onChange={(e) => setF({ ...f, modelTier: e.target.value as SkillVersion["modelTier"] })}><option value="ADVANCED">Avançado</option><option value="STANDARD">Intermediário</option><option value="FAST">Rápido</option></select></Field>
          <Field label="O que mudou?" id="sv-note"><input id="sv-note" className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <div className="row"><Button variant="primary" busy={busy} onClick={save}>Criar versão (rascunho)</Button><Button variant="ghost" onClick={onDone}>Cancelar</Button></div>
      </div>
    </Card>
  );
}

function SkillTester({ skill, loadK }: { skill: Skill; onPick: (n: number) => void; loadK: (clientId: string) => Promise<Parameters<typeof testSkill>[3]> }) {
  const { p, clients } = useApp();
  const draft = [...skill.versions].reverse().find((x) => x.status === "DRAFT");
  const [clientId, setClientId] = useState(clients.data[0]?.id ?? "");
  const [vn, setVn] = useState(String(draft?.version ?? skill.activeVersion));
  // Quando surge um rascunho novo, ele passa a ser a versão testada por padrão
  React.useEffect(() => { if (draft) setVn(String(draft.version)); }, [draft?.version]);
  const [prompt, setPrompt] = useState("");
  const [results, setResults] = useState<{ label: string; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  async function run() {
    if (prompt.trim().length < 5) return toast.err("Escreva um pedido de teste.");
    setBusy(true); setResults([]);
    try {
      const k = await loadK(clientId);
      const tested = skill.versions.find((x) => String(x.version) === vn)!;
      const active = activeVersion(skill);
      const targets = tested.version === skill.activeVersion || !active ? [tested] : [active, tested];
      const out = await Promise.all(targets.map((t) => testSkill(p.sample!, skill, t, k, prompt).then((text) => ({ label: t.version === skill.activeVersion ? `Ativa (v${t.version})` : `Testada (v${t.version})`, text }))));
      setResults(out);
    } catch (e) { toast.err(sampleErrorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Testar resultados" sub="O mesmo pedido com a versão ativa e com a escolhida, usando o contexto real do cliente">
      <div className="stack-sm">
        <div className="grid-2">
          <Field label="Cliente" id="st-client"><select id="st-client" className="input" value={clientId} onChange={(e) => setClientId(e.target.value)}>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Versão" id="st-v"><select id="st-v" className="input" value={vn} onChange={(e) => setVn(e.target.value)}>{skill.versions.map((x) => <option key={x.version} value={x.version}>v{x.version}{x.version === skill.activeVersion ? " (ativa)" : x.status === "DRAFT" ? " (rascunho)" : ""}</option>)}</select></Field>
        </div>
        <Field label="Pedido de teste" id="st-prompt"><textarea id="st-prompt" rows={3} className="input" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ex.: crie a legenda de um post sobre o combo de café da manhã" /></Field>
        <div className="row"><Button variant="primary" busy={busy} onClick={run}>{busy ? "O Claude está respondendo…" : "Testar lado a lado"}</Button></div>
        {results.length > 0 && <div className={results.length > 1 ? "grid-2" : ""}>{results.map((r) => <div key={r.label} className="result"><p className="label">{r.label}</p><div className="pre small">{r.text}</div></div>)}</div>}
      </div>
    </Card>
  );
}
