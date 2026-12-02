import { useApp } from "../app";
import { DriveBrowser, DriveLink } from "./drive";
import { analyzeClientProfile } from "../lib/ai";
import { loadKnowledge } from "../lib/knowledge";
import { runJob } from "../lib/jobs";
import { useJobs } from "../ui/jobs";
import { ClientAvatar } from "../ui/avatar";
import { readFontMeta, WEIGHT_NAMES, weightLabel, type FontMeta } from "../lib/fonts";
import { fontFileMeta } from "../lib/design";
import { analyzeImage, extractBrandFromManual, summarizeDocument, type ExtractedBrand } from "../lib/ai";
import { audit, clean, newId, now, useCollection } from "../lib/data";
import { formatSize, optimizeImage } from "../lib/files";
import { ANALYZABLE, assetErrorMessage, DOC_TYPES, DOCX_TYPE, extractText, fileType, formatBytes, IMAGE_TYPES, imageSize, renderPdfPages, uploadAsset } from "../lib/files";
import { useKnowledge } from "../lib/knowledge";
import type { Brand, BrandColor, Client, ClientFile, FileKind, Profile, Reference } from "../lib/model";
import { dbErrorMessage, sampleErrorMessage } from "../lib/platform";
import { Badge, Button, Card, ConfirmButton, cx, Empty, Field, fmtDate, Loading, Modal, Notice, toast } from "../ui/kit";
import { Icon } from "../ui/icon";

const { useState, useMemo, useRef } = React;

const PROFILE_FIELDS: { key: keyof Profile; label: string; rows?: number; list?: boolean; hint?: string }[] = [
  { key: "businessDescription", label: "Descrição do negócio", rows: 3 },
  { key: "productsServices", label: "Produtos e serviços", rows: 3 },
  { key: "differentiators", label: "Diferenciais competitivos", rows: 2 },
  { key: "region", label: "Região de atuação", rows: 1 },
  { key: "website", label: "Site e redes sociais", rows: 2 },
  { key: "marketingGoals", label: "Objetivos de marketing", rows: 2 },
  { key: "positioning", label: "Posicionamento", rows: 2 },
  { key: "targetAudience", label: "Público-alvo", rows: 2 },
  { key: "personas", label: "Personas", rows: 3, hint: "Uma por linha: nome, perfil, dores e desejos" },
  { key: "toneOfVoice", label: "Tom de voz", rows: 2 },
  { key: "language", label: "Linguagem utilizada", rows: 2 },
  { key: "recommendedWords", label: "Palavras recomendadas", rows: 2, list: true, hint: "Separadas por vírgula ou uma por linha" },
  { key: "forbiddenWords", label: "Palavras e abordagens proibidas", rows: 2, list: true, hint: "A IA nunca usará estes termos" },
  { key: "communicationRestrictions", label: "Restrições de comunicação", rows: 2 },
  { key: "objections", label: "Principais objeções dos clientes", rows: 2 },
  { key: "currentOffers", label: "Ofertas e campanhas vigentes", rows: 2 },
  { key: "mainCompetitors", label: "Principais concorrentes", rows: 2 },
];
const COMPLETENESS: (keyof Profile)[] = ["businessDescription", "productsServices", "differentiators", "region", "marketingGoals", "positioning", "targetAudience", "toneOfVoice", "forbiddenWords", "objections"];

export function completeness(p?: Profile) {
  if (!p) return 0;
  const n = COMPLETENESS.filter((k) => { const v = p[k]; return Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim() !== ""; }).length;
  return Math.round((n / COMPLETENESS.length) * 100);
}
const toList = (v: string) => v.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean);

// ───────────────────────── Lista ─────────────────────────

export function ClientsPage() {
  const { clients, contents, go, p } = useApp();
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Clientes</h1><p className="muted">Cada cliente tem a própria base de conhecimento, usada pelo Claude em todas as tarefas.</p></div>
        {p.canWrite && <Button variant="primary" onClick={() => setCreating(true)}>Novo cliente</Button>}
      </div>
      {clients.loading ? <Loading stale={clients.stale} /> : clients.data.length === 0 ? (
        <Empty title="Nenhum cliente ainda" action={p.canWrite && <Button variant="primary" onClick={() => setCreating(true)}>Cadastrar o primeiro cliente</Button>}>
          Comece pelo nome e segmento; depois preencha a base de conhecimento.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Cliente</th><th>Segmento</th><th>Status</th><th>Base de conhecimento</th><th className="num">Conteúdos</th></tr></thead>
            <tbody>
              {clients.data.map((c) => {
                const pct = completeness(c.profile);
                return (
                  <tr key={c.id} className="clickable" onClick={() => go("cliente-" + c.id)}>
                    <td><a href={"#cliente-" + c.id} onClick={(e) => e.preventDefault()} className="client-cell"><ClientAvatar client={c} size={34} /><strong>{c.name}</strong></a></td>
                    <td className="muted">{c.segment || "—"}</td>
                    <td><Badge tone={c.status === "ACTIVE" ? "good" : "neutral"}>{c.status === "ACTIVE" ? "Ativo" : c.status === "PAUSED" ? "Pausado" : "Arquivado"}</Badge></td>
                    <td><div className="meter" title={`${pct}%`}><div style={{ width: `${Math.max(3, pct)}%` }} className={pct >= 80 ? "meter-good" : pct >= 50 ? "meter-warn" : "meter-bad"} /></div><span className="small muted">{pct}%</span></td>
                    <td className="num">{contents.data.filter((x) => x.clientId === c.id && x.status !== "ARCHIVED").length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {creating && <NewClientModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewClientModal({ onClose }: { onClose: () => void }) {
  const { p, go } = useApp();
  const [form, setForm] = useState({ name: "", segment: "", posts: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (form.name.trim().length < 2) return setError("Informe o nome da empresa.");
    setBusy(true);
    try {
      const id = newId();
      await p.db!.doc(`clients/${id}`).set(clean({ name: form.name.trim(), segment: form.segment.trim() || undefined, status: "ACTIVE", contractedPostsPerMonth: form.posts ? Number(form.posts) : null, profile: {}, brand: { colors: [] }, createdAt: now(), updatedAt: now() }));
      await audit(p.db, p.userId, "client.create", "Client", `Cliente "${form.name.trim()}" cadastrado`, { entityId: id, clientId: id });
      toast.ok("Cliente cadastrado.");
      onClose();
      go("cliente-" + id);
    } catch (err) {
      setError(dbErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Novo cliente" onClose={onClose} dirty={Boolean(form.name.trim() || form.segment.trim())}>
      <form onSubmit={save} className="stack">
        {error && <Notice tone="bad">{error}</Notice>}
        <Field label="Nome da empresa" id="nc-name"><input id="nc-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
        <Field label="Segmento" id="nc-seg"><input id="nc-seg" className="input" value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })} placeholder="Ex.: padaria artesanal, clínica odontológica" /></Field>
        <Field label="Publicações contratadas por mês" id="nc-posts" hint="Usado nos alertas de frequência"><input id="nc-posts" type="number" min={0} className="input input-narrow" value={form.posts} onChange={(e) => setForm({ ...form, posts: e.target.value })} /></Field>
        <div className="row"><Button variant="primary" type="submit" busy={busy}>Cadastrar</Button><Button variant="ghost" type="button" onClick={onClose}>Cancelar</Button></div>
      </form>
    </Modal>
  );
}

// ───────────────────────── Detalhe ─────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Tab = "base" | "identidade" | "imagens" | "documentos" | "referencias" | "preferencias";

export function ClientDetail({ id }: { id: string }) {
  const { clients, go } = useApp();
  const k = useKnowledge(id);
  const [tab, setTab] = useState<Tab>("base");
  const client = clients.data.find((c) => c.id === id);
  if (clients.loading) return <Loading stale={clients.stale} />;
  if (!client) return <Empty title="Cliente não encontrado" action={<Button onClick={() => go("clientes")}>Voltar para clientes</Button>} />;
  const images = k.files.filter((f) => f.kind === "IMAGE" || f.kind === "VIDEO");
  const docs = k.files.filter((f) => f.kind === "DOCUMENT");
  const pct = completeness(client.profile);
  const TABS: { value: Tab; label: string; icon: string; count?: number; hint: string }[] = [
    { value: "base", label: "Base de conhecimento", icon: "book-open", hint: `${pct}% completa` },
    { value: "identidade", label: "Identidade visual", icon: "palette", hint: plural(client.brand?.colors?.length ?? 0, "cor", "cores") + " · " + plural(k.files.filter((f) => !["IMAGE", "VIDEO", "DOCUMENT"].includes(f.kind)).length, "arquivo", "arquivos") },
    { value: "imagens", label: "Banco de imagens", icon: "image", count: images.length, hint: images.length ? plural(images.length, "arquivo", "arquivos") : "vazio" },
    { value: "documentos", label: "Documentos", icon: "file-text", count: docs.length, hint: docs.length ? plural(docs.length, "arquivo", "arquivos") : "vazio" },
    { value: "referencias", label: "Referências", icon: "star", count: k.references.length, hint: k.references.length ? plural(k.references.length, "salva", "salvas") : "nenhuma" },
    { value: "preferencias", label: "Aprendizados", icon: "lightbulb", count: k.preferences.filter((x) => x.active).length, hint: plural(k.preferences.filter((x) => x.active).length, "ativo", "ativos") },
  ];
  return (
    <div className="stack">
      <a href="#clientes" className="back" onClick={(e) => { e.preventDefault(); go("clientes"); }}>← Clientes</a>
      <section className="client-hero card">
        <AvatarEditor client={client} />
        <div className="grow-min client-hero-main">
          <h1>{client.name}</h1>
          <p className="muted small">{client.segment || "Segmento não informado"}{client.contractedPostsPerMonth ? ` · ${client.contractedPostsPerMonth} posts/mês` : ""}{client.status !== "ACTIVE" ? " · inativo" : ""}</p>
          <div className="kb-meter" title="Quanto da base de conhecimento está preenchida">
            <span className="kb-meter-bar"><span style={{ width: `${pct}%` }} className={pct >= 70 ? "good" : pct >= 40 ? "mid" : "low"} /></span>
            <span className="tiny muted">Base {pct}% completa{pct < 70 ? " — quanto mais completa, melhores as criações do Claude" : ""}</span>
          </div>
        </div>
        <div className="client-hero-actions"><DriveLink client={client} /><Button onClick={() => go("planejamento")}>Planejamentos</Button></div>
      </section>
      <nav className="client-tabs" role="tablist" aria-label="Seções do cliente">
        {TABS.map((t) => (
          <button key={t.value} role="tab" aria-selected={tab === t.value} className={cx("client-tab", tab === t.value && "client-tab-on")} onClick={() => setTab(t.value)}>
            <span className="client-tab-icon"><Icon name={t.icon} size={18} /></span>
            <span className="client-tab-text"><span className="client-tab-label">{t.label}</span><span className="client-tab-hint">{t.hint}</span></span>
          </button>
        ))}
      </nav>
      {tab === "base" && <ProfileTab client={client} />}
      {tab === "identidade" && <BrandTab client={client} files={k.files} />}
      {tab === "imagens" && <ImagesTab client={client} files={images} />}
      {tab === "documentos" && <DocumentsTab client={client} files={docs} />}
      {tab === "referencias" && <ReferencesTab client={client} refs={k.references} />}
      {tab === "preferencias" && <PreferencesTab client={client} />}
    </div>
  );
}

function ProfileTab({ client }: { client: Client }) {
  const { p } = useApp();
  const initial = useMemo(() => Object.fromEntries(PROFILE_FIELDS.map((f) => {
    const v = client.profile?.[f.key];
    return [f.key, Array.isArray(v) ? v.join("\n") : (v ?? "")];
  })) as Record<string, string>, [client.id]);
  const initialBasics = { name: client.name, segment: client.segment ?? "", posts: String(client.contractedPostsPerMonth ?? ""), status: client.status };
  const [form, setForm] = useState(initial);
  const [basics, setBasics] = useState(initialBasics);
  // Compara com o que foi salvo por último (não com o que estava ao abrir a página)
  const [saved, setSaved] = useState(() => JSON.stringify([initial, initialBasics]));
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify([form, basics]) !== saved;
  async function save() {
    if (basics.name.trim().length < 2) return toast.err("Informe o nome da empresa.");
    setBusy(true);
    try {
      const profile: Profile = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, f.list ? toList(form[f.key]) : form[f.key].trim()]));
      await p.db!.doc(`clients/${client.id}`).update(clean({ name: basics.name.trim(), segment: basics.segment.trim(), contractedPostsPerMonth: basics.posts ? Number(basics.posts) : null, status: basics.status, profile, updatedAt: now() }));
      await audit(p.db, p.userId, "client.knowledge.update", "Client", `Base de conhecimento de "${basics.name}" atualizada`, { entityId: client.id, clientId: client.id });
      setSaved(JSON.stringify([form, basics]));
      toast.ok("Base de conhecimento salva.");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  const ro = !p.canWrite;
  return (
    <div className="stack">
      <Card title="Dados básicos">
        <div className="grid-3">
          <Field label="Nome" id="cb-name"><input id="cb-name" className="input" disabled={ro} value={basics.name} onChange={(e) => setBasics({ ...basics, name: e.target.value })} /></Field>
          <Field label="Segmento" id="cb-seg"><input id="cb-seg" className="input" disabled={ro} value={basics.segment} onChange={(e) => setBasics({ ...basics, segment: e.target.value })} /></Field>
          <div className="grid-2">
            <Field label="Posts/mês" id="cb-posts"><input id="cb-posts" type="number" min={0} className="input" disabled={ro} value={basics.posts} onChange={(e) => setBasics({ ...basics, posts: e.target.value })} /></Field>
            <Field label="Status" id="cb-status"><select id="cb-status" className="input" disabled={ro} value={basics.status} onChange={(e) => setBasics({ ...basics, status: e.target.value as Client["status"] })}><option value="ACTIVE">Ativo</option><option value="PAUSED">Pausado</option><option value="ARCHIVED">Arquivado</option></select></Field>
          </div>
        </div>
      </Card>
      {!ro && <AutoFillCard client={client} form={form} setForm={setForm} basics={basics} setBasics={setBasics} />}
      <Card title="Base de conhecimento" sub="O Claude consulta tudo isto antes de criar qualquer conteúdo deste cliente.">
        <div className="grid-2">
          {PROFILE_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} id={"pf-" + f.key} hint={f.hint}>
              <textarea id={"pf-" + f.key} className="input" rows={f.rows ?? 2} disabled={ro} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
            </Field>
          ))}
        </div>
      </Card>
      {!ro && <div className="savebar"><Button variant="primary" onClick={save} busy={busy} disabled={!dirty}>{dirty ? "Salvar alterações" : "Tudo salvo"}</Button></div>}
    </div>
  );
}

const VISUAL_KINDS: { value: FileKind; label: string }[] = [
  { value: "LOGO", label: "Logos e versões" }, { value: "GRAPHIC_ELEMENT", label: "Elementos gráficos" }, { value: "TEXTURE", label: "Texturas e padrões" },
  { value: "ICON", label: "Ícones" }, { value: "FRAME", label: "Molduras" }, { value: "TEMPLATE", label: "Templates aprovados" },
  { value: "APPROVED_DESIGN", label: "Designs aprovados" }, { value: "REJECTED_DESIGN", label: "Designs rejeitados" },
];

const BRAND_TEXT_FIELDS: { key: keyof Brand; label: string; hint?: string; rows: number }[] = [
  { key: "typographyNotes", label: "Uso da tipografia", hint: "Pesos, hierarquia, tamanhos, combinações", rows: 2 },
  { key: "graphicStyle", label: "Estilo gráfico", rows: 2 },
  { key: "textures", label: "Texturas e grafismos", hint: "Padrões, formas, molduras e elementos de apoio", rows: 2 },
  { key: "logoUsage", label: "Uso do logo", hint: "Versões, área de proteção, tamanho mínimo, fundos e usos proibidos", rows: 3 },
  { key: "photographicStyle", label: "Estilo fotográfico", rows: 2 },
  { key: "visualGuidelines", label: "Diretrizes visuais", hint: "Regras de composição e o que evitar", rows: 3 },
];

function BrandTab({ client, files }: { client: Client; files: ClientFile[] }) {
  const { p } = useApp();
  const [brand, setBrand] = useState<Brand>(() => ({ colors: [], ...client.brand }));
  const [busy, setBusy] = useState(false);
  const [pendingApply, setPendingApply] = useState(false);
  const colors = brand.colors ?? [];
  const setColor = (i: number, patch: Partial<BrandColor>) => setBrand({ ...brand, colors: colors.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  async function save() {
    const bad = colors.find((c) => !/^#[0-9a-fA-F]{6}$/.test(c.hex));
    if (bad) return toast.err(`Cor "${bad.name || bad.hex}" fora do formato #RRGGBB.`);
    setBusy(true);
    try {
      await p.db!.doc(`clients/${client.id}`).update(clean({ brand: { ...brand, colors: colors.map((c) => ({ ...c, hex: c.hex.toUpperCase() })) }, updatedAt: now() }));
      await audit(p.db, p.userId, "client.brand.update", "Client", `Identidade visual de "${client.name}" atualizada${pendingApply ? " a partir do manual da marca" : ""}`, { entityId: client.id, clientId: client.id });
      setPendingApply(false);
      toast.ok("Identidade visual salva.");
    } catch (e) { toast.err(dbErrorMessage(e)); } finally { setBusy(false); }
  }
  function applyExtraction(x: ExtractedBrand, manualFileId: string) {
    // Só substitui o que o manual trouxe; o que veio vazio mantém o valor atual
    const keep = (v: string, cur?: string) => v || cur || "";
    setBrand({
      ...brand,
      colors: x.colors.length ? x.colors : colors,
      primaryFont: keep(x.primaryFont, brand.primaryFont), secondaryFont: keep(x.secondaryFont, brand.secondaryFont),
      typographyNotes: keep(x.typographyNotes, brand.typographyNotes), graphicStyle: keep(x.graphicStyle, brand.graphicStyle),
      textures: keep(x.textures, brand.textures), logoUsage: keep(x.logoUsage, brand.logoUsage),
      photographicStyle: keep(x.photographicStyle, brand.photographicStyle), visualGuidelines: keep(x.visualGuidelines, brand.visualGuidelines),
      manualFileId, extractedAt: now(),
    });
    setPendingApply(true);
    toast.info("Dados do manual aplicados abaixo. Revise e clique em “Salvar identidade visual”.");
  }
  const rgb = (hex: string) => { if (!/^#[0-9a-f]{6}$/i.test(hex)) return ""; const n = parseInt(hex.slice(1), 16); return `RGB ${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`; };
  const ro = !p.canWrite;
  const visual = files.filter((f) => VISUAL_KINDS.some((k) => k.value === f.kind));
  const manuals = files.filter((f) => f.kind === "BRAND_MANUAL");
  const fonts = files.filter((f) => f.kind === "FONT");
  return (
    <div className="stack">
      <BrandManualCard client={client} manuals={manuals} onApply={applyExtraction} />
      {pendingApply && <Notice tone="warn">Há dados do manual ainda não salvos. Revise a paleta e os campos abaixo e clique em “Salvar identidade visual”.</Notice>}
      <Card title="Paleta de cores" sub={manuals.length ? undefined : "Sem manual da marca? Preencha à mão."}>
        <div className="stack-sm">
          {colors.length === 0 && <p className="small muted">Nenhuma cor cadastrada.</p>}
          {colors.map((c, i) => (
            <div key={i} className="color-row">
              <input type="color" aria-label="Cor" disabled={ro} value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : "#000000"} onChange={(e) => setColor(i, { hex: e.target.value.toUpperCase() })} />
              <input className="input mono input-narrow" aria-label="HEX" disabled={ro} value={c.hex} onChange={(e) => setColor(i, { hex: e.target.value })} />
              <input className="input" aria-label="Nome da cor" disabled={ro} placeholder="Nome" value={c.name} onChange={(e) => setColor(i, { name: e.target.value })} />
              <select className="input input-narrow" aria-label="Papel" disabled={ro} value={c.role} onChange={(e) => setColor(i, { role: e.target.value as BrandColor["role"] })}>
                <option value="primary">Primária</option><option value="secondary">Secundária</option><option value="accent">Destaque</option><option value="neutral">Neutra</option>
              </select>
              <span className="small muted mono">{rgb(c.hex)}</span>
              {!ro && <button className="icon-btn" aria-label="Remover cor" onClick={() => setBrand({ ...brand, colors: colors.filter((_, j) => j !== i) })}>✕</button>}
            </div>
          ))}
          {!ro && <Button small onClick={() => setBrand({ ...brand, colors: [...colors, { name: "", hex: "#000000", role: colors.length ? "secondary" : "primary" }] })}>Adicionar cor</Button>}
        </div>
      </Card>
      <Card title="Tipografia e estilo">
        <div className="grid-2">
          <Field label="Tipografia principal" id="br-f1"><input id="br-f1" className="input" disabled={ro} value={brand.primaryFont ?? ""} onChange={(e) => setBrand({ ...brand, primaryFont: e.target.value })} /></Field>
          <Field label="Tipografia secundária" id="br-f2"><input id="br-f2" className="input" disabled={ro} value={brand.secondaryFont ?? ""} onChange={(e) => setBrand({ ...brand, secondaryFont: e.target.value })} /></Field>
          {BRAND_TEXT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} id={"br-" + f.key} hint={f.hint}>
              <textarea id={"br-" + f.key} className="input" rows={f.rows} disabled={ro} value={(brand[f.key] as string) ?? ""} onChange={(e) => setBrand({ ...brand, [f.key]: e.target.value })} />
            </Field>
          ))}
        </div>
        {!ro && <div className="row" style={{ marginTop: 12 }}><Button variant="primary" busy={busy} onClick={save}>Salvar identidade visual</Button></div>}
      </Card>
      <Card title="Arquivos de fonte" sub="Envie só fontes com licença de uso (.ttf, .otf, .woff, .woff2)">
        <Uploader client={client} kinds={[{ value: "FONT", label: "Fonte" }]} accept=".ttf,.otf,.woff,.woff2" />
        {fonts.length === 0 ? <p className="small muted" style={{ marginTop: 8 }}>Nenhuma fonte enviada.</p> : (
          <ul className="plain-list" style={{ marginTop: 8 }}>{fonts.map((f) => <FontRow key={f.id} client={client} file={f} />)}</ul>
        )}
      </Card>
      <Card title="Biblioteca visual" sub="Logos, elementos, templates e exemplos aprovados ou rejeitados">
        <Uploader client={client} kinds={VISUAL_KINDS} accept="image/*,application/pdf" />
        {VISUAL_KINDS.map((k) => {
          const items = visual.filter((f) => f.kind === k.value);
          return items.length ? (
            <div key={k.value} style={{ marginTop: 16 }}>
              <h3 className="h3">{k.label} <span className="muted">· {items.length}</span></h3>
              <div className="gallery">{items.map((f) => <FileCard key={f.id} client={client} file={f} contain />)}</div>
            </div>
          ) : null;
        })}
      </Card>
    </div>
  );
}

/** Manual da marca: o Claude lê o texto e as páginas e extrai paleta, tipografia, grafismos e regras. */
function BrandManualCard({ client, manuals, onApply }: { client: Client; manuals: ClientFile[]; onApply: (x: ExtractedBrand, fileId: string) => void }) {
  const { p } = useApp();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState("");
  const latest = manuals[0];
  const extraction = (latest as (ClientFile & { brandExtraction?: ExtractedBrand }) | undefined)?.brandExtraction;

  async function read(file: Blob, mimeType: string, fileId: string, title: string) {
    if (!p.sample) throw new Error("O Claude não está disponível nesta visualização; o manual ficou salvo para ler depois.");
    setStep("Extraindo o texto do manual…");
    const text = mimeType === "application/pdf" ? (await extractText(file, mimeType).catch(() => "")) ?? "" : "";
    setStep("Preparando as páginas para o Claude ver cores, logos e grafismos…");
    const lim = await p.sample.limits().catch(() => null);
    const maxImages = Math.min(lim?.images?.maxCount ?? 0, 8);
    const pages = !maxImages ? [] : mimeType === "application/pdf" ? await renderPdfPages(file, maxImages).catch(() => []) : [file];
    setStep("O Claude está lendo o manual…");
    const x = await extractBrandFromManual(p.sample, title, text, pages);
    await p.db!.doc(`clients/${client.id}/files/${fileId}`).update(clean({
      brandExtraction: x, summary: x.summary, keyFacts: x.missing.length ? [`Não informado ou estimado no manual: ${x.missing.join("; ")}`] : [], aiStatus: "DONE",
    }));
    if (text) await p.db!.doc(`clients/${client.id}/texts/${fileId}`).set({ text: text.slice(0, 120_000) });
    await audit(p.db, p.userId, "brand.manual.extract", "File", `Claude leu o manual da marca "${title}" (${x.colors.length} cores)`, { clientId: client.id, entityId: fileId });
    return x;
  }

  async function onFile(list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    setError("");
    const type = fileType(file);
    if (!(type === "application/pdf" || ANALYZABLE.includes(type))) return setError("Envie o manual em PDF (ou uma imagem JPG/PNG).");
    if (!p.assets) return setError("Envio de arquivos disponível só para Editores desta página.");
    try {
      setStep("Enviando o manual…");
      const up = await uploadAsset(p.assets, file);
      const fid = newId();
      await p.db!.doc(`clients/${client.id}/files/${fid}`).set(clean({
        kind: "BRAND_MANUAL", title: file.name.replace(/\.[^.]+$/, ""), assetId: up.id, url: up.url, mimeType: type, size: file.size,
        tags: [], aiTags: [], aiStatus: "PENDING", favorite: false, createdAt: now(), createdBy: p.userId,
      }));
      const x = await read(file, type, fid, file.name);
      toast.ok(`Manual lido: ${x.colors.length} cores e ${[x.primaryFont, x.secondaryFont].filter(Boolean).length} fontes encontradas. Revise e aplique.`);
    } catch (e) {
      setError(assetErrorMessage(e, `"${file.name}"`) ?? ((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error && e.message ? e.message : dbErrorMessage(e)));
    } finally { setStep(null); }
  }

  async function reread() {
    if (!latest) return;
    setError("");
    try {
      setStep("Baixando o manual…");
      const blob = await (await fetch(latest.url)).blob();
      await read(blob, latest.mimeType, latest.id, latest.title);
      toast.ok("Manual lido de novo.");
    } catch (e) {
      setError((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error && e.message ? e.message : dbErrorMessage(e));
    } finally { setStep(null); }
  }

  return (
    <Card title="Manual da marca" sub="Anexe o manual e o Claude extrai paleta, tipografia, texturas, grafismos e regras de uso. Você revisa antes de salvar."
      actions={p.canWrite && p.assets && (
        <label className={"btn btn-primary" + (step ? " is-busy" : "")}>
          {latest ? "Anexar outro manual" : "Anexar manual da marca"}
          <input type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp" disabled={Boolean(step)} onChange={(e) => { void onFile(e.target.files); e.target.value = ""; }} />
        </label>
      )}>
      <div className="stack-sm">
        {error && <Notice tone="bad">{error}</Notice>}
        {step && <p className="step-now"><span className="spinner" aria-hidden="true" />{step}</p>}
        {!latest && !step && <p className="small muted">O cliente não tem manual? Sem problema: preencha a identidade visual à mão nos campos abaixo.</p>}
        {latest && (
          <div className="row wrap small">
            <a href={latest.url} target="_blank" rel="noreferrer"><strong>{latest.title}</strong></a>
            <span className="muted">· {formatBytes(latest.size)} · {fmtDate(latest.createdAt)}</span>
            {latest.aiStatus === "DONE" ? <Badge tone="good">Lido pelo Claude</Badge> : <Badge tone="info">Ainda não lido</Badge>}
            {p.canWrite && p.sample && !step && <button className="link" onClick={reread}>{latest.aiStatus === "DONE" ? "Ler de novo" : "Ler com Claude"}</button>}
          </div>
        )}
        {extraction && !step && (
          <div className="extraction">
            {extraction.summary && <p>{extraction.summary}</p>}
            {extraction.colors.length > 0 && (
              <div className="swatches">{extraction.colors.map((c) => (
                <span key={c.hex} className="swatch"><span className="swatch-chip" style={{ background: c.hex }} aria-hidden="true" /><span className="mono tiny">{c.hex}</span><span className="tiny muted">{c.name}</span></span>
              ))}</div>
            )}
            <dl className="brief small">
              {extraction.primaryFont && <><dt>Fontes</dt><dd>{[extraction.primaryFont, extraction.secondaryFont].filter(Boolean).join(" · ")}</dd></>}
              {extraction.textures && <><dt>Texturas e grafismos</dt><dd>{extraction.textures}</dd></>}
              {extraction.logoUsage && <><dt>Uso do logo</dt><dd>{extraction.logoUsage}</dd></>}
            </dl>
            {extraction.missing.length > 0 && <p className="small text-warn">Não informado ou estimado: {extraction.missing.join("; ")}</p>}
            {p.canWrite && <div className="row"><Button variant="primary" onClick={() => onApply(extraction, latest!.id)}>Aplicar à identidade visual</Button></div>}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Uma fonte enviada, com prévia no próprio tipo. */
function FontRow({ client, file }: { client: Client; file: ClientFile }) {
  const { p } = useApp();
  const preview = "fonte-" + file.id;
  const [state, setState] = useState<"loading" | "ok" | "fail">("loading");
  const [meta, setMeta] = useState<FontMeta | null>(file.fontFamily ? { family: file.fontFamily, weight: file.fontWeight ?? 400, style: file.fontStyle ?? "normal" } : null);
  const [edit, setEdit] = useState(false);
  React.useEffect(() => {
    let alive = true;
    const face = new FontFace(preview, `url(${file.url})`);
    face.load().then((f) => { document.fonts.add(f); if (alive) setState("ok"); }).catch(() => alive && setState("fail"));
    // Cadastros antigos: lê família e peso do próprio arquivo
    if (!file.fontFamily) void fontFileMeta(file).then((m) => alive && setMeta(m));
    return () => { alive = false; };
  }, [file.url]);
  async function saveMeta(m: FontMeta) {
    setMeta(m);
    await p.db!.doc(`clients/${client.id}/files/${file.id}`).update({ fontFamily: m.family.trim(), fontWeight: m.weight, fontStyle: m.style }).catch((e) => toast.err(dbErrorMessage(e)));
  }
  return (
    <li className="font-row">
      <div className="grow">
        <p className="small"><strong>{file.title}</strong> <span className="muted tiny">· {formatBytes(file.size)}</span></p>
        {meta && !edit && (
          <p className="tiny">Família <strong>{meta.family}</strong> · peso {weightLabel(meta.weight)}{meta.style === "italic" ? " · itálico" : ""} {p.canWrite && <button className="link" onClick={() => setEdit(true)}>corrigir</button>}</p>
        )}
        {meta && edit && (
          <div className="row wrap" style={{ marginTop: 4 }}>
            <input className="input input-narrow" aria-label={`Família de ${file.title}`} value={meta.family} onChange={(e) => setMeta({ ...meta, family: e.target.value })} />
            <select className="input input-narrow" aria-label={`Peso de ${file.title}`} value={meta.weight} onChange={(e) => setMeta({ ...meta, weight: Number(e.target.value) })}>{Object.keys(WEIGHT_NAMES).map((w) => <option key={w} value={w}>{weightLabel(Number(w))}</option>)}</select>
            <label className="check small"><input type="checkbox" checked={meta.style === "italic"} onChange={(e) => setMeta({ ...meta, style: e.target.checked ? "italic" : "normal" })} /> Itálico</label>
            <Button small variant="primary" onClick={async () => { await saveMeta(meta); setEdit(false); toast.ok("Fonte atualizada."); }}>Salvar</Button>
          </div>
        )}
        <p className="font-sample" style={state === "ok" ? { fontFamily: `"${preview}", sans-serif` } : undefined}>
          {state === "fail" ? "Prévia indisponível para este arquivo." : "Pão de verdade, perto de você — ABC abc 123"}
        </p>
      </div>
      <a className="btn btn-ghost btn-sm" href={file.url} target="_blank" rel="noreferrer">Baixar</a>
      {p.canWrite && <ConfirmButton small variant="ghost" label="Excluir" question="Excluir?" confirmLabel="Excluir" onConfirm={async () => {
        await p.db!.doc(`clients/${client.id}/files/${file.id}`).delete();
        await p.assets?.delete(file.assetId).catch(() => {});
      }} />}
    </li>
  );
}

function Uploader({ client, kinds, accept, folder }: { client: Client; kinds: { value: FileKind; label: string }[]; accept: string; folder?: string }) {
  const { p } = useApp();
  const [kind, setKind] = useState<FileKind>(kinds[0].value);
  const [tags, setTags] = useState("");
  const [optimize, setOptimize] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!p.canWrite) return null;
  if (!p.assets) return <Notice tone="warn">Envio de arquivos disponível só para quem tem acesso de edição (Editor) a esta página.</Notice>;
  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true); setError("");
    let ok = 0, saved = 0;
    for (const original of Array.from(list)) {
      try {
        const isDoc = kind === "DOCUMENT";
        // Imagens são otimizadas antes de guardar (economiza espaço sem perder qualidade para posts)
        const opt = optimize && kind !== "FONT" && !isDoc ? await optimizeImage(original, kind === "IMAGE" ? 2160 : 2000) : null;
        const file = opt?.file ?? original;
        if (opt?.changed) saved += opt.before - opt.after;
        const type = fileType(file);
        if (isDoc && !DOC_TYPES.includes(type)) throw new Error(`"${file.name}": envie PDF, Word (.docx) ou texto. Planilhas e apresentações: exporte em PDF.`);
        if (kind === "IMAGE" && !IMAGE_TYPES.includes(type)) throw new Error(`"${file.name}" não é uma imagem aceita (JPG, PNG, GIF, WEBP, SVG).`);
        if (kind === "FONT" && !type.startsWith("font/")) throw new Error(`"${file.name}" não é um arquivo de fonte (.ttf, .otf, .woff ou .woff2).`);
        // Word não pode ser guardado no armazenamento do claude.ai: guardamos só o texto extraído
        const up = type === DOCX_TYPE ? null : await uploadAsset(p.assets!, file);
        const dims = await imageSize(file);
        const fid = newId();
        let hasText = false;
        if (isDoc) {
          const text = await extractText(file, type).catch(() => null);
          if (text) { await p.db!.doc(`clients/${client.id}/texts/${fid}`).set({ text }); hasText = true; }
          if (!up && !hasText) throw new Error(`"${file.name}": não foi possível ler o texto deste Word. Exporte em PDF e envie de novo.`);
        }
        const analyzable = ANALYZABLE.includes(type) && kind !== "FONT";
        const font = kind === "FONT" ? await readFontMeta(file, file.name) : null;
        await p.db!.doc(`clients/${client.id}/files/${fid}`).set(clean({
          kind, title: original.name.replace(/\.[^.]+$/, ""), assetId: up?.id ?? "", url: up?.url ?? "", mimeType: type, size: file.size,
          width: dims?.width, height: dims?.height, tags: toList(tags).map((t) => t.toLowerCase()), aiTags: [],
          aiStatus: isDoc ? (hasText ? "PENDING" : "SKIPPED") : analyzable ? "PENDING" : "SKIPPED", favorite: false, folder: folder || undefined, hasText, createdAt: now(), createdBy: p.userId,
          fontFamily: font?.family, fontWeight: font?.weight, fontStyle: font?.style,
        }));
        ok++;
      } catch (e) {
        setError(assetErrorMessage(e, `"${original.name}"`) ?? (e instanceof Error && e.message ? e.message : dbErrorMessage(e)));
      }
    }
    if (ok) {
      await audit(p.db, p.userId, "file.upload", "File", `${ok} arquivo(s) enviados para "${client.name}"`, { clientId: client.id });
      toast.ok(`${ok} arquivo(s) enviados.${saved > 0 ? ` Otimização economizou ${formatSize(saved)}.` : ""}${kind === "DOCUMENT" ? " Use “Resumir com Claude” para colocá-los no contexto." : ""}`);
      storageChanged();
    }
    setBusy(false);
  }
  return (
    <div className="uploader">
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="row wrap">
        {kinds.length > 1 && (
          <select className="input input-narrow" aria-label="Tipo de arquivo" value={kind} onChange={(e) => setKind(e.target.value as FileKind)}>
            {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        )}
        {kind !== "DOCUMENT" && kind !== "FONT" && <input className="input" aria-label="Tags" placeholder="Tags (opcional): produto, equipe, fachada" value={tags} onChange={(e) => setTags(e.target.value)} />}
        {kind !== "DOCUMENT" && kind !== "FONT" && <label className="check small" title="Reduz para até 2160 px e recomprime: economiza espaço sem perder qualidade para posts"><input type="checkbox" checked={optimize} onChange={(e) => setOptimize(e.target.checked)} /> Otimizar imagens</label>}
        <label className={"btn btn-primary" + (busy ? " is-busy" : "")}>
          {busy ? "Enviando…" : "Escolher arquivos"}
          <input type="file" multiple accept={accept} hidden disabled={busy} onChange={(e) => { void onFiles(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
    </div>
  );
}

/** Avisa o medidor de armazenamento para recarregar. */
function storageChanged() { window.dispatchEvent(new Event("mibia-storage")); }

/** Uso do espaço de arquivos desta página (limite do claude.ai por artifact). */
export function StorageMeter() {
  const { p } = useApp();
  const [u, setU] = useState<{ files: number; bytes: number; maxFiles: number; maxBytes: number } | null>(null);
  React.useEffect(() => {
    const load = () => p.assets?.list().then((r) => setU(r.usage)).catch(() => setU(null));
    load();
    window.addEventListener("mibia-storage", load);
    return () => window.removeEventListener("mibia-storage", load);
  }, [p.assets]);
  if (!u || !u.maxBytes) return null;
  const pct = Math.min(100, Math.max(u.bytes / u.maxBytes, u.maxFiles ? u.files / u.maxFiles : 0) * 100);
  return (
    <div className="storage" title="Espaço de arquivos desta página no claude.ai">
      <div className="row between small"><span>Armazenamento</span><span className={pct > 85 ? "text-bad" : "muted"}>{formatSize(u.bytes)} de {formatSize(u.maxBytes)}{u.maxFiles ? ` · ${u.files}/${u.maxFiles} arquivos` : ""}</span></div>
      <div className="meter" role="meter" aria-label="Uso do armazenamento" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: pct + "%" }} className={pct > 85 ? "meter-bad" : pct > 65 ? "meter-warn" : ""} /></div>
      {pct > 85 && <p className="tiny text-bad">Quase cheio: otimize as imagens (selecione e use “Otimizar”), exclua as que não usa ou mova o acervo bruto para o Google Drive.</p>}
    </div>
  );
}

async function deleteFile(p: ReturnType<typeof useApp>["p"], client: Client, file: ClientFile) {
  await p.db!.doc(`clients/${client.id}/files/${file.id}`).delete();
  if (file.kind === "DOCUMENT") await p.db!.doc(`clients/${client.id}/texts/${file.id}`).delete().catch(() => {});
  if (file.assetId) await p.assets?.delete(file.assetId).catch(() => {});
  storageChanged();
}

function FileCard({ client, file, contain, onAnalyze, selected, onToggle, folders, showFolder }: { client: Client; file: ClientFile; contain?: boolean; onAnalyze?: () => void; selected?: boolean; onToggle?: () => void; folders?: string[]; showFolder?: boolean }) {
  const [moving, setMoving] = useState(false);
  const { p } = useApp();
  const ref = p.db!.doc(`clients/${client.id}/files/${file.id}`);
  const isImg = file.mimeType.startsWith("image/");
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(file.title);
  const [tags, setTags] = useState((file.tags ?? []).join(", "));
  async function remove() {
    try {
      await deleteFile(p, client, file);
      await audit(p.db, p.userId, "file.delete", "File", `Arquivo "${file.title}" excluído`, { clientId: client.id, entityId: file.id });
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function saveEdit() {
    try { await ref.update({ title: title.trim() || file.title, tags: toList(tags).map((t) => t.toLowerCase()) }); setEditing(false); } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  return (
    <div className={"file-card" + (selected ? " file-card-sel" : "")}>
      {onToggle && <label className="file-check" title="Selecionar"><input type="checkbox" aria-label={`Selecionar ${file.title}`} checked={Boolean(selected)} onChange={onToggle} /></label>}
      <a href={file.url} target="_blank" rel="noreferrer" className={"thumb" + (contain ? " thumb-contain" : "")}>
        {isImg ? <img src={file.url} alt={file.aiDescription || file.title} loading="lazy" /> : <span className="thumb-icon">{file.mimeType.includes("pdf") ? "PDF" : file.kind === "FONT" ? "Aa" : "ARQ"}</span>}
        {file.aiStatus === "PENDING" && isImg && <span className="thumb-badge"><Badge tone="info">Sem análise</Badge></span>}
      </a>
      <div className="file-meta">
        {editing ? (
          <div className="stack-sm">
            <input className="input" aria-label="Título" value={title} onChange={(e) => setTitle(e.target.value)} />
            <input className="input" aria-label="Tags" value={tags} onChange={(e) => setTags(e.target.value)} />
            <div className="row"><Button small variant="primary" onClick={saveEdit}>Salvar</Button><Button small variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button></div>
          </div>
        ) : (
          <>
            <div className="row between">
              <strong className="truncate" title={file.title}>{file.title}</strong>
              {p.canWrite && <button className={"star" + (file.favorite ? " star-on" : "")} aria-label={file.favorite ? "Remover dos favoritos" : "Marcar como favorita"} onClick={() => ref.update({ favorite: !file.favorite }).catch((e) => toast.err(dbErrorMessage(e)))}>★</button>}
            </div>
            {file.aiDescription && <p className="small muted clamp2">{file.aiDescription}</p>}
            <div className="chips">
              {(file.tags ?? []).map((t) => <span key={"m" + t} className="chip">{t}</span>)}
              {(file.aiTags ?? []).filter((t) => !(file.tags ?? []).includes(t)).slice(0, 8).map((t) => <span key={"a" + t} className="chip chip-ai" title="Tag do Claude">{t}</span>)}
            </div>
            <p className="tiny muted">{showFolder && file.folder ? `📁 ${file.folder} · ` : ""}{file.width ? `${file.width}×${file.height} · ` : ""}{formatBytes(file.size)} · {fmtDate(file.createdAt)}</p>
            {moving && folders && (
              <select className="input" aria-label={`Mover ${file.title} para a pasta`} value={file.folder ?? ""} onChange={async (e) => {
                try { await ref.update({ folder: e.target.value || null }); toast.ok(e.target.value ? `Movida para "${e.target.value}".` : "Movida para Sem pasta."); setMoving(false); } catch (er) { toast.err(dbErrorMessage(er)); }
              }}>
                <option value="">Sem pasta</option>
                {folders.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            )}
            {p.canWrite && (
              <div className="row small">
                <button className="link" onClick={() => setEditing(true)}>Editar</button>
                {folders && <button className="link" onClick={() => setMoving(!moving)}>Mover</button>}
                {onAnalyze && isImg && file.aiStatus !== "SKIPPED" && <button className="link" onClick={onAnalyze}>{file.aiStatus === "DONE" ? "Reanalisar" : "Analisar com Claude"}</button>}
                <span className="grow" />
                <ConfirmButton small variant="ghost" label="Excluir" question="Excluir?" confirmLabel="Excluir" onConfirm={remove} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ImagesTab({ client, files }: { client: Client; files: ClientFile[] }) {
  const { p } = useApp();
  const [q, setQ] = useState("");
  const [onlyFav, setOnlyFav] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  // Pastas: null = todas; "" = sem pasta; nome = dentro da pasta
  const [folder, setFolder] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const folders = Array.from(new Set([...(client.imageFolders ?? []), ...files.map((f) => f.folder).filter(Boolean) as string[]])).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const inFolder = (f: ClientFile) => folder === null || (folder === "" ? !f.folder : f.folder === folder);
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const shown = files.filter((f) => inFolder(f) && (!onlyFav || f.favorite) && words.every((w) => [f.title, f.aiDescription ?? "", ...(f.tags ?? []), ...(f.aiTags ?? [])].some((s) => s.toLowerCase().includes(w))));
  const pending = files.filter((f) => f.aiStatus === "PENDING" && ANALYZABLE.includes(f.mimeType));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTags, setBulkTags] = useState("");
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const sel = files.filter((f) => selected.has(f.id));
  const allShownSelected = shown.length > 0 && shown.every((f) => selected.has(f.id));
  const toggle = (id: string) => { const n = new Set(selected); n.has(id) ? n.delete(id) : n.add(id); setSelected(n); };

  /** Aplica uma alteração a cada imagem selecionada. */
  async function bulk(kind: string, label: string, fn: (f: ClientFile) => Promise<void>) {
    setBulkBusy(kind);
    let ok = 0;
    for (const f of sel) { try { await fn(f); ok++; } catch (e) { toast.err(`${f.title}: ${dbErrorMessage(e)}`); } }
    await audit(p.db, p.userId, `file.bulk.${kind}`, "File", `${label}: ${ok} arquivo(s) de "${client.name}"`, { clientId: client.id });
    toast.ok(`${label}: ${ok} arquivo(s).`);
    setBulkBusy(null);
    return ok;
  }
  const fileRef = (f: ClientFile) => p.db!.doc(`clients/${client.id}/files/${f.id}`);
  const clientRef = p.db!.doc(`clients/${client.id}`);
  async function createFolder(name: string) {
    const n = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!n) return toast.err("Dê um nome para a pasta.");
    if (folders.some((f) => f.toLowerCase() === n.toLowerCase())) return toast.err("Já existe uma pasta com esse nome.");
    try {
      await clientRef.update({ imageFolders: [...folders, n] });
      await audit(p.db, p.userId, "folder.create", "Client", `Pasta "${n}" criada em "${client.name}"`, { clientId: client.id });
      setNewFolder(null); setFolder(n); setSelected(new Set());
      return n;
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function renameFolder(old: string, name: string) {
    const n = name.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!n || n === old) return setRenaming(null);
    if (folders.some((f) => f !== old && f.toLowerCase() === n.toLowerCase())) return toast.err("Já existe uma pasta com esse nome.");
    try {
      await clientRef.update({ imageFolders: folders.map((f) => (f === old ? n : f)) });
      for (const f of files.filter((x) => x.folder === old)) await fileRef(f).update({ folder: n });
      await audit(p.db, p.userId, "folder.rename", "Client", `Pasta "${old}" renomeada para "${n}"`, { clientId: client.id });
      setRenaming(null); setFolder(n);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function deleteFolder(name: string) {
    try {
      for (const f of files.filter((x) => x.folder === name)) await fileRef(f).update({ folder: null });
      await clientRef.update({ imageFolders: folders.filter((f) => f !== name) });
      await audit(p.db, p.userId, "folder.delete", "Client", `Pasta "${name}" excluída (imagens foram para Sem pasta)`, { clientId: client.id });
      setFolder(null); toast.ok("Pasta excluída. As imagens dela foram para “Sem pasta”.");
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function moveSelected(dest: string) {
    await bulk("move", dest ? `Movidas para a pasta "${dest}"` : "Movidas para Sem pasta", (f) => fileRef(f).update({ folder: dest || null }));
    setSelected(new Set());
  }
  async function addTags() {
    const add = toList(bulkTags).map((t) => t.toLowerCase());
    if (!add.length) return toast.err("Escreva as tags separadas por vírgula.");
    await bulk("tag", `Tags adicionadas (${add.join(", ")})`, (f) => fileRef(f).update({ tags: Array.from(new Set([...(f.tags ?? []), ...add])) }));
    setBulkTags("");
  }
  /** Recomprime imagens já guardadas: envia a versão otimizada e apaga a original. */
  async function optimizeSelected() {
    let saved = 0;
    await bulk("optimize", "Otimizadas", async (f) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(f.mimeType) || !p.assets) return;
      const blob = await (await fetch(f.url)).blob();
      const ext = f.mimeType === "image/png" ? "png" : f.mimeType === "image/webp" ? "webp" : "jpg";
      const r = await optimizeImage(new File([blob], `${f.title}.${ext}`, { type: f.mimeType }), f.kind === "IMAGE" ? 2160 : 2000);
      if (!r.changed) return;
      const up = await p.assets.upload(r.file, { type: r.file.type });
      const dims = await imageSize(r.file);
      await fileRef(f).update(clean({ assetId: up.id, url: up.url, mimeType: r.file.type, size: r.file.size, width: dims?.width, height: dims?.height }));
      if (f.assetId) await p.assets.delete(f.assetId).catch(() => {});
      saved += r.before - r.after;
    });
    toast.ok(saved > 0 ? `Espaço liberado: ${formatSize(saved)}.` : "As imagens selecionadas já estavam otimizadas.");
    storageChanged();
  }
  async function removeTags() {
    const rm = toList(bulkTags).map((t) => t.toLowerCase());
    if (!rm.length) return toast.err("Escreva as tags a remover.");
    await bulk("untag", `Tags removidas (${rm.join(", ")})`, (f) => fileRef(f).update({ tags: (f.tags ?? []).filter((t) => !rm.includes(t)), aiTags: (f.aiTags ?? []).filter((t) => !rm.includes(t.toLowerCase())) }));
    setBulkTags("");
  }

  async function analyze(list: ClientFile[]) {
    if (!p.sample) return toast.err("O Claude não está disponível nesta visualização.");
    for (const [i, f] of list.entries()) {
      setRunning(`Analisando ${i + 1} de ${list.length}…`);
      try {
        const blob = await (await fetch(f.url)).blob();
        const r = await analyzeImage(p.sample, blob, f.title);
        await p.db!.doc(`clients/${client.id}/files/${f.id}`).update({ aiDescription: r.description, aiTags: r.tags, aiStatus: "DONE" });
      } catch (e) {
        toast.err(`${f.title}: ${sampleErrorMessage(e)}`);
        if ((e as { code?: string })?.code === "not_granted" || (e as { code?: string })?.code === "rate_limited") break;
      }
    }
    setRunning(null);
    await audit(p.db, p.userId, "file.analyze", "File", `${list.length} imagem(ns) analisadas pelo Claude`, { clientId: client.id });
  }

  return (
    <div className="stack">
      <StorageMeter />
      {client.driveFolder && p.mcp && <DriveBrowser client={client} files={files} folders={folders} currentFolder={folder} />}
      {!client.driveFolder && p.mcp && p.canWrite && <p className="small muted">Dica: vincule a pasta do cliente no Google Drive (botão no topo) para navegar e importar imagens de lá.</p>}
      <Card title="Enviar imagens e vídeos" sub="O Claude descreve cada imagem e gera tags de pessoas, produtos e ambientes, usadas na busca e na criação dos conteúdos.">
        {folder && <p className="small" style={{ marginBottom: 6 }}>Os arquivos vão para a pasta <strong>📁 {folder}</strong>.</p>}
        <Uploader client={client} kinds={[{ value: "IMAGE", label: "Imagem" }, { value: "VIDEO", label: "Vídeo" }]} accept="image/*,video/mp4,video/quicktime,video/webm" folder={folder || undefined} />
      </Card>
      <div className="folder-bar" role="tablist" aria-label="Pastas">
        <button role="tab" aria-selected={folder === null} className={cx("folder", folder === null && "folder-on")} onClick={() => { setFolder(null); setSelected(new Set()); }}>Todas <span className="tab-count">{files.length}</span></button>
        {folders.map((f) => (
          <button key={f} role="tab" aria-selected={folder === f} className={cx("folder", folder === f && "folder-on")} onClick={() => { setFolder(f); setSelected(new Set()); }}>📁 {f} <span className="tab-count">{files.filter((x) => x.folder === f).length}</span></button>
        ))}
        {files.some((x) => !x.folder) && folders.length > 0 && <button role="tab" aria-selected={folder === ""} className={cx("folder", folder === "" && "folder-on")} onClick={() => { setFolder(""); setSelected(new Set()); }}>Sem pasta <span className="tab-count">{files.filter((x) => !x.folder).length}</span></button>}
        {p.canWrite && (newFolder === null
          ? <button className="folder folder-new" onClick={() => setNewFolder("")}>+ Nova pasta</button>
          : <span className="row" style={{ gap: 4 }}>
              <input className="input input-narrow" autoFocus aria-label="Nome da nova pasta" placeholder="Nome da pasta" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void createFolder(newFolder); if (e.key === "Escape") setNewFolder(null); }} />
              <Button small variant="primary" onClick={() => createFolder(newFolder)}>Criar</Button>
              <Button small variant="ghost" onClick={() => setNewFolder(null)}>Cancelar</Button>
            </span>)}
      </div>
      {p.canWrite && folder && (
        <div className="row wrap small">
          {renaming === null ? <>
            <strong>📁 {folder}</strong>
            <button className="link" onClick={() => setRenaming(folder)}>Renomear</button>
            <ConfirmButton small variant="ghost" label="Excluir pasta" question="Excluir a pasta? As imagens dela vão para “Sem pasta”." confirmLabel="Excluir pasta" onConfirm={() => deleteFolder(folder)} />
          </> : <>
            <input className="input input-narrow" aria-label="Novo nome da pasta" value={renaming} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void renameFolder(folder, renaming)} />
            <Button small variant="primary" onClick={() => renameFolder(folder, renaming)}>Salvar</Button>
            <Button small variant="ghost" onClick={() => setRenaming(null)}>Cancelar</Button>
          </>}
        </div>
      )}
      <div className="row wrap">
        <input className="input grow" aria-label="Buscar imagens" placeholder="Buscar por título, descrição ou tag" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={onlyFav} onChange={(e) => setOnlyFav(e.target.checked)} /> Só favoritas</label>
        {p.canWrite && pending.length > 0 && <Button variant="primary" busy={Boolean(running)} onClick={() => analyze(pending)}>{running ?? `Analisar ${pending.length} com Claude`}</Button>}
      </div>
      {p.canWrite && shown.length > 0 && (
        <div className="row wrap small">
          <label className="check"><input type="checkbox" aria-label="Selecionar todas as imagens" checked={allShownSelected} onChange={() => setSelected(allShownSelected ? new Set([...selected].filter((id) => !shown.some((f) => f.id === id))) : new Set([...selected, ...shown.map((f) => f.id)]))} /> {allShownSelected ? "Desmarcar todas" : `Selecionar todas${q || onlyFav ? " as encontradas" : ""} (${shown.length})`}</label>
          {sel.length > 0 && <span className="muted">{sel.length} selecionada(s)</span>}
        </div>
      )}
      {p.canWrite && sel.length > 0 && (
        <div className="bulkbar" role="toolbar" aria-label="Ações para as imagens selecionadas">
          <strong>{sel.length} selecionada(s)</strong>
          <span className="row" style={{ gap: 6 }}>
            <input className="input input-narrow" aria-label="Tags para as selecionadas" placeholder="tags: equipe, produto" value={bulkTags} onChange={(e) => setBulkTags(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void addTags()} />
            <Button small variant="primary" busy={bulkBusy === "tag"} disabled={Boolean(bulkBusy)} onClick={addTags}>Etiquetar</Button>
            <Button small busy={bulkBusy === "untag"} disabled={Boolean(bulkBusy)} onClick={removeTags}>Remover tags</Button>
          </span>
          <Button small busy={bulkBusy === "optimize"} disabled={Boolean(bulkBusy)} onClick={optimizeSelected} title="Reduz o tamanho dos arquivos para liberar espaço">Otimizar</Button>
          <Button small disabled={Boolean(bulkBusy)} onClick={() => bulk("fav", "Favoritadas", (f) => fileRef(f).update({ favorite: true }))}>★ Favoritar</Button>
          <Button small variant="ghost" disabled={Boolean(bulkBusy)} onClick={() => bulk("unfav", "Desfavoritadas", (f) => fileRef(f).update({ favorite: false }))}>Tirar dos favoritos</Button>
          {p.sample && sel.some((f) => ANALYZABLE.includes(f.mimeType)) && <Button small busy={Boolean(running)} disabled={Boolean(bulkBusy) || Boolean(running)} onClick={() => analyze(sel.filter((f) => ANALYZABLE.includes(f.mimeType)))}>{running ?? "Analisar com Claude"}</Button>}
          <select className="input input-narrow" aria-label="Mover para a pasta" value="" disabled={Boolean(bulkBusy)} onChange={(e) => { if (e.target.value) void moveSelected(e.target.value === "__none__" ? "" : e.target.value); }}>
            <option value="">Mover para a pasta…</option>
            {folders.filter((f) => f !== folder).map((f) => <option key={f} value={f}>📁 {f}</option>)}
            {folder !== "" && <option value="__none__">Sem pasta</option>}
          </select>
          <select className="input input-narrow" aria-label="Enviar para a identidade visual" value="" disabled={Boolean(bulkBusy)} onChange={async (e) => {
            const kind = e.target.value as FileKind; if (!kind) return;
            const label = [{ value: "IMAGE", label: "Banco de imagens" }, ...VISUAL_KINDS].find((k) => k.value === kind)?.label ?? kind;
            await bulk("kind", `Movidas para ${label}`, (f) => fileRef(f).update({ kind })); setSelected(new Set());
          }}>
            <option value="">Enviar para a identidade…</option>
            {VISUAL_KINDS.map((k) => <option key={k.value} value={k.value}>Identidade visual › {k.label}</option>)}
          </select>
          <ConfirmButton small variant="danger" label="Excluir" question={`Excluir ${sel.length} arquivo(s)? Não dá para desfazer.`} confirmLabel="Excluir" onConfirm={async () => { await bulk("delete", "Excluídas", (f) => deleteFile(p, client, f)); setSelected(new Set()); }} />
          <Button small variant="ghost" onClick={() => setSelected(new Set())}>Limpar seleção</Button>
        </div>
      )}
      {shown.length === 0 ? <Empty title={folder ? "Pasta vazia" : files.length ? "Nada encontrado" : "Nenhuma imagem ainda"}>{folder ? "Envie imagens com esta pasta aberta ou mova imagens para cá (selecione e use “Mover para a pasta”)." : files.length ? "Tente outras palavras." : "Envie fotos de produtos, equipe, ambientes e bastidores."}</Empty> : (
        <div className="gallery">{shown.map((f) => <FileCard key={f.id} client={client} file={f} onAnalyze={() => analyze([f])} selected={selected.has(f.id)} onToggle={p.canWrite ? () => toggle(f.id) : undefined} folders={p.canWrite ? folders : undefined} showFolder={folder === null} />)}</div>
      )}
    </div>
  );
}

function DocumentsTab({ client, files }: { client: Client; files: ClientFile[] }) {
  const { p } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  async function summarize(f: ClientFile) {
    if (!p.sample) return toast.err("O Claude não está disponível nesta visualização.");
    setBusyId(f.id);
    try {
      const snap = await p.db!.doc(`clients/${client.id}/texts/${f.id}`).get();
      const text = (snap.data()?.text as string) ?? "";
      if (!text.trim()) throw Object.assign(new Error(), { code: "empty" });
      const r = await summarizeDocument(p.sample, f.title, text);
      await p.db!.doc(`clients/${client.id}/files/${f.id}`).update({ summary: r.summary, keyFacts: r.keyFacts, aiStatus: "DONE" });
      await audit(p.db, p.userId, "document.summarize", "File", `Documento "${f.title}" resumido pelo Claude`, { clientId: client.id, entityId: f.id });
      toast.ok("Resumo salvo no contexto do cliente.");
    } catch (e) {
      toast.err((e as { code?: string })?.code === "empty" ? "Este documento não tem texto extraível (pode ser um PDF escaneado)." : sampleErrorMessage(e));
    } finally { setBusyId(null); }
  }
  return (
    <div className="stack">
      <Card title="Enviar documentos" sub="PDF, Word (.docx) e texto. O texto é extraído aqui mesmo; o resumo do Claude entra no contexto do cliente.">
        <Uploader client={client} kinds={[{ value: "DOCUMENT", label: "Documento" }]} accept=".pdf,.docx,.txt,.md,.csv" />
      </Card>
      {files.length === 0 ? <Empty title="Nenhum documento">Materiais institucionais, tabelas de preço, apresentações em PDF.</Empty> : files.map((f) => (
        <Card key={f.id} title={f.title} sub={`${formatBytes(f.size)} · ${fmtDate(f.createdAt)}`}
          actions={<>
            {f.aiStatus === "DONE" ? <Badge tone="good">No contexto</Badge> : f.aiStatus === "SKIPPED" ? <Badge>Sem texto extraível</Badge> : <Badge tone="info">Aguardando resumo</Badge>}
            {p.canWrite && f.hasText && <Button small variant={f.aiStatus === "DONE" ? "ghost" : "primary"} busy={busyId === f.id} onClick={() => summarize(f)}>{f.aiStatus === "DONE" ? "Resumir de novo" : "Resumir com Claude"}</Button>}
            {f.url ? <a className="btn btn-ghost btn-sm" href={f.url} target="_blank" rel="noreferrer">Abrir</a> : <span className="tiny muted">só o texto foi guardado</span>}
          </>}>
          {f.summary ? (
            <div className="stack-sm">
              <p>{f.summary}</p>
              {f.keyFacts?.length ? <ul className="list">{f.keyFacts.map((k, i) => <li key={i}>{k}</li>)}</ul> : null}
            </div>
          ) : <p className="muted small">Sem resumo ainda.</p>}
        </Card>
      ))}
    </div>
  );
}

const REF_TYPES: Record<Reference["type"], string> = { IMAGE: "Imagem", VIDEO: "Vídeo", POST_LINK: "Link de publicação", DESIGN: "Design", COPY: "Copy", CAMPAIGN: "Campanha" };

function ReferencesTab({ client, refs }: { client: Client; refs: Reference[] }) {
  const { p } = useApp();
  const blank = { type: "POST_LINK" as Reference["type"], title: "", url: "", content: "", theme: "", format: "", style: "", notes: "" };
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Reference["type"] | "">("");
  // Edição: a referência aberta no formulário e se o arquivo anexado dela deve sair
  const [editing, setEditing] = useState<Reference | null>(null);
  const [dropFile, setDropFile] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  function startEdit(r: Reference) {
    setEditing(r); setFile(null); setDropFile(false);
    setForm({ type: r.type, title: r.title, url: r.url ?? "", content: r.content ?? "", theme: r.theme ?? "", format: r.format ?? "", style: r.style ?? "", notes: r.notes ?? "" });
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  function cancelEdit() { setEditing(null); setForm(blank); setFile(null); setDropFile(false); }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (form.title.trim().length < 2) return toast.err("Informe um título.");
    if (form.url && !/^https:\/\//.test(form.url)) return toast.err("O link precisa começar com https://");
    const keepsFile = Boolean(editing?.fileUrl) && !dropFile;
    if (!form.url && !form.content && !file && !keepsFile) return toast.err("Informe um link, um arquivo ou o texto da referência.");
    setBusy(true);
    try {
      let up: { id: string; url: string } | undefined, fileMime: string | undefined;
      if (file) { if (!p.assets) throw new Error("Envio de arquivos só para Editores."); up = await uploadAsset(p.assets, file); fileMime = fileType(file); }
      const fields = { ...form, title: form.title.trim(), url: form.url || null, content: form.content || null, theme: form.theme || null, format: form.format || null, style: form.style || null, notes: form.notes || null };
      if (editing) {
        const fileChange = up ? { fileUrl: up.url, fileMime, fileAssetId: up.id, fileName: file!.name } : dropFile ? { fileUrl: null, fileMime: null, fileAssetId: null, fileName: null } : {};
        await p.db!.doc(`clients/${client.id}/references/${editing.id}`).update({ ...fields, ...fileChange, updatedAt: now() });
        // O arquivo antigo sai do armazenamento quando foi removido ou trocado
        if ((up || dropFile) && editing.fileAssetId && p.assets) await p.assets.delete(editing.fileAssetId).catch(() => {});
        await audit(p.db, p.userId, "reference.update", "Reference", `Referência "${fields.title}" editada${up ? " (arquivo trocado)" : dropFile ? " (arquivo removido)" : ""}`, { entityId: editing.id, clientId: client.id });
        toast.ok("Referência atualizada.");
        cancelEdit();
      } else {
        await p.db!.collection(`clients/${client.id}/references`).add(clean({ ...form, title: form.title.trim(), url: form.url || undefined, fileUrl: up?.url, fileMime, fileAssetId: up?.id, fileName: file?.name, createdAt: now() }));
        await audit(p.db, p.userId, "reference.create", "Reference", `Referência "${form.title}" adicionada`, { clientId: client.id });
        setForm(blank); setFile(null);
        toast.ok("Referência salva.");
      }
    } catch (err) { toast.err(assetErrorMessage(err) ?? (err instanceof Error && err.message ? err.message : dbErrorMessage(err))); } finally { setBusy(false); }
  }
  async function remove(r: Reference) {
    try {
      await p.db!.doc(`clients/${client.id}/references/${r.id}`).delete();
      if (r.fileAssetId && p.assets) await p.assets.delete(r.fileAssetId).catch(() => {});
      await audit(p.db, p.userId, "reference.delete", "Reference", `Referência "${r.title}" excluída`, { entityId: r.id, clientId: client.id });
      if (editing?.id === r.id) cancelEdit();
      toast.ok("Referência excluída.");
    } catch (err) { toast.err(dbErrorMessage(err)); }
  }
  const shown = filter ? refs.filter((r) => r.type === filter) : refs;
  return (
    <div className="stack">
      {refs.some((r) => r.url && !r.fileUrl && (r.type === "DESIGN" || r.type === "IMAGE")) && (
        <Notice tone="warn">Algumas referências visuais são só links (ex.: Behance, Instagram). O Claude não consegue abrir sites — ele lê só o título e as observações. Para ele <strong>ver</strong> o design, anexe um print/imagem da referência (tipo “Design” ou “Imagem”).</Notice>
      )}
      {p.canWrite && (
        <div ref={formRef}>
        <Card className={cx(editing && "card-editing")} title={editing ? `Editando: ${editing.title}` : "Nova referência"} sub={editing ? "Altere os campos, troque ou remova o arquivo e salve." : "O Claude consulta as referências ao sugerir conteúdos e designs. Referências de design com imagem anexada são vistas pelo Claude ao criar as artes."}>
          <form onSubmit={save} className="stack-sm">
            <div className="grid-3">
              <Field label="Tipo" id="rf-type"><select id="rf-type" className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as Reference["type"] })}>{Object.entries(REF_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Título" id="rf-title"><input id="rf-title" className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
              <Field label="Link" id="rf-url"><input id="rf-url" className="input" placeholder="https://…" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
              <Field label="Tema" id="rf-theme"><input id="rf-theme" className="input" value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value })} /></Field>
              <Field label="Formato" id="rf-format"><input id="rf-format" className="input" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })} /></Field>
              <Field label="Estilo" id="rf-style"><input id="rf-style" className="input" value={form.style} onChange={(e) => setForm({ ...form, style: e.target.value })} /></Field>
            </div>
            {(form.type === "COPY" || form.type === "CAMPAIGN") && <Field label="Texto da referência" id="rf-content"><textarea id="rf-content" className="input" rows={3} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} /></Field>}
            <Field label="Observações" id="rf-notes"><input id="rf-notes" className="input" placeholder="O que aproveitar desta referência" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
            {editing?.fileUrl && !file && (
              <div className={cx("ref-attach", dropFile && "ref-attach-off")}>
                {editing.fileMime?.startsWith("image/") ? <img src={editing.fileUrl} alt="" className="ref-attach-img" /> : <span className="ref-attach-icon" aria-hidden="true">📎</span>}
                <span className="small grow-min">{dropFile ? <><strong>Arquivo será removido</strong> ao salvar.</> : <>Arquivo anexado{editing.fileName ? `: ${editing.fileName}` : ""}</>}</span>
                {dropFile ? <Button small variant="ghost" type="button" onClick={() => setDropFile(false)}>Manter arquivo</Button>
                  : <Button small variant="danger" type="button" onClick={() => setDropFile(true)}>Excluir arquivo</Button>}
              </div>
            )}
            <div className="row wrap">
              {p.assets && (
                <label className="btn btn-secondary">
                  {file ? `Novo arquivo: ${file.name}` : editing?.fileUrl ? "Trocar arquivo" : "Anexar imagem/vídeo/PDF"}
                  <input type="file" hidden accept="image/*,video/*,application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
              )}
              {file && <Button small variant="ghost" type="button" onClick={() => setFile(null)}>Desfazer arquivo novo</Button>}
              <span className="grow" />
              {editing && <Button variant="ghost" type="button" onClick={cancelEdit}>Cancelar edição</Button>}
              <Button variant="primary" type="submit" busy={busy}>{editing ? "Salvar alterações" : "Salvar referência"}</Button>
            </div>
          </form>
        </Card>
        </div>
      )}
      <div className="row wrap">
        <button className={"pill" + (!filter ? " pill-on" : "")} onClick={() => setFilter("")}>Todas</button>
        {Object.entries(REF_TYPES).map(([v, l]) => <button key={v} className={"pill" + (filter === v ? " pill-on" : "")} onClick={() => setFilter(v as Reference["type"])}>{l}</button>)}
      </div>
      {shown.length === 0 ? <Empty title="Nenhuma referência">Guarde posts, campanhas, designs e textos de inspiração.</Empty> : (
        <div className="grid-2">
          {shown.map((r) => (
            <div key={r.id} className={cx("card card-pad stack-sm", editing?.id === r.id && "card-editing")}>
              <div className="row between"><strong>{r.title}</strong><Badge tone="accent">{REF_TYPES[r.type]}</Badge></div>
              {r.fileUrl && r.fileMime?.startsWith("image/") && <img src={r.fileUrl} alt={r.title} className="ref-img" />}
              <p className="small muted">{[r.theme && `Tema: ${r.theme}`, r.format && `Formato: ${r.format}`, r.style && `Estilo: ${r.style}`].filter(Boolean).join(" · ")}</p>
              {r.content && <p className="small pre">{r.content}</p>}
              {r.notes && <p className="small">{r.notes}</p>}
              <div className="row small">
                {r.url && /^https:\/\//.test(r.url) && <a href={r.url} target="_blank" rel="noreferrer noopener">Abrir link</a>}
                {r.fileUrl && <a href={r.fileUrl} target="_blank" rel="noreferrer">Abrir arquivo</a>}
                <span className="grow" />
                {p.canWrite && <Button small variant="ghost" onClick={() => startEdit(r)}>Editar</Button>}
                {p.canWrite && <ConfirmButton small variant="ghost" label="Excluir" question="Excluir esta referência?" confirmLabel="Excluir" onConfirm={() => remove(r)} />}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PreferencesTab({ client }: { client: Client }) {
  const { p } = useApp();
  const k = useKnowledge(client.id);
  const [text, setText] = useState("");
  const [cat, setCat] = useState("tom");
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (text.trim().length < 5) return;
    try {
      await p.db!.collection(`clients/${client.id}/preferences`).add({ category: cat, statement: text.trim(), source: "MANUAL", weight: 1, active: true, createdAt: now() });
      setText("");
      toast.ok("Aprendizado registrado.");
    } catch (err) { toast.err(dbErrorMessage(err)); }
  }
  const prefs = [...k.preferences].sort((a, b) => b.weight - a.weight);
  return (
    <div className="stack">
      <Card title="Aprendizados do cliente" sub="Gerados a partir das rejeições com motivo (Produção) ou registrados à mão. O Claude segue todos os ativos.">
        {p.canWrite && (
          <form onSubmit={add} className="row wrap" style={{ marginBottom: 16 }}>
            <select className="input input-narrow" aria-label="Categoria" value={cat} onChange={(e) => setCat(e.target.value)}>
              {["tom", "linguagem", "visual", "temas", "formato", "informação"].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input className="input grow" aria-label="Novo aprendizado" placeholder="Ex.: evitar humor em posts sobre saúde" value={text} onChange={(e) => setText(e.target.value)} />
            <Button type="submit" variant="primary">Adicionar</Button>
          </form>
        )}
        {prefs.length === 0 ? <p className="muted">Nenhum aprendizado ainda.</p> : (
          <ul className="plain-list">
            {prefs.map((x) => (
              <li key={x.id} className={"pref" + (x.active ? "" : " pref-off")}>
                <Badge>{x.category}</Badge>
                <span className="grow">{x.statement}</span>
                <span className="tiny muted">{x.source === "FEEDBACK" ? `rejeições: ${x.weight}` : x.source === "AUDIT" ? `auditoria${x.weight > 1 ? ` ×${x.weight}` : ""}` : "manual"}</span>
                {p.canWrite && <button className="link small" onClick={() => p.db!.doc(`clients/${client.id}/preferences/${x.id}`).update({ active: !x.active })}>{x.active ? "Desativar" : "Reativar"}</button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Foto de perfil do cliente: clique para enviar (recortada em quadrado e otimizada) ou trocar. */
function AvatarEditor({ client }: { client: Client }) {
  const { p } = useApp();
  const [busy, setBusy] = useState(false);
  const logos = useCollection<ClientFile>(p.db, `clients/${client.id}/files`, ["kind", "==", "LOGO"]);
  async function setFrom(blob: Blob) {
    if (!p.assets || !p.db) return;
    setBusy(true);
    try {
      const square = await squareCrop(blob, 400);
      const up = await uploadAsset(p.assets, new File([square], "perfil.jpg", { type: "image/jpeg" }));
      const old = client.avatarAssetId;
      await p.db.doc(`clients/${client.id}`).update({ avatarUrl: up.url, avatarAssetId: up.id, updatedAt: now() });
      if (old) await p.assets.delete(old).catch(() => {});
      toast.ok("Foto de perfil atualizada.");
    } catch (e) { toast.err(assetErrorMessage(e, "a foto") ?? dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!p.db) return;
    await p.db.doc(`clients/${client.id}`).update({ avatarUrl: null, avatarAssetId: null }).catch((e) => toast.err(dbErrorMessage(e)));
    if (client.avatarAssetId) await p.assets?.delete(client.avatarAssetId).catch(() => {});
  }
  if (!p.canWrite || !p.assets) return <ClientAvatar client={client} size={56} />;
  const logo = logos.data.find((f) => f.mimeType?.startsWith("image/"));
  return (
    <div className="avatar-edit">
      <label className={"avatar-btn" + (busy ? " is-busy" : "")} title="Trocar foto de perfil">
        <ClientAvatar client={client} size={56} />
        <span className="avatar-cam" aria-hidden="true">✎</span>
        <input type="file" accept="image/*" hidden aria-label="Enviar foto de perfil do cliente" onChange={(e) => { const f = e.target.files?.[0]; if (f) void setFrom(f); e.target.value = ""; }} />
      </label>
      <div className="avatar-actions tiny">
        {!client.avatarUrl && logo && <button className="link" onClick={async () => setFrom(await (await fetch(logo.url)).blob())}>usar o logo</button>}
        {client.avatarUrl && <button className="link" onClick={remove}>remover foto</button>}
      </div>
    </div>
  );
}

/** Recorta o centro da imagem em quadrado e reduz (foto de perfil). */
async function squareCrop(blob: Blob, side: number): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas"); c.width = side; c.height = side;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, side, side);
    ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, side, side);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Falha ao preparar a foto."))), "image/jpeg", 0.9));
  } finally { URL.revokeObjectURL(url); }
}

/** "Preencher com Claude": lê documentos, fotos, referências, manual e o material colado/anexado e sugere cada campo. */
function AutoFillCard({ client, form, setForm, basics, setBasics }: {
  client: Client; form: Record<string, string>; setForm: (f: Record<string, string>) => void;
  basics: { name: string; segment: string; posts: string; status: Client["status"] }; setBasics: (b: { name: string; segment: string; posts: string; status: Client["status"] }) => void;
}) {
  const { p, skills, contents } = useApp();
  const [extra, setExtra] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const jobsNow = useJobs();
  const running = jobsNow.some((j) => j.status === "running" && j.target === client.id && j.kind === "profile");
  const sug = client.profileSuggestion;
  const label = (key: string) => PROFILE_FIELDS.find((f) => f.key === key)?.label ?? key;
  function analyze() {
    if (!p.sample) return toast.err("O Claude não está disponível nesta visualização.");
    const text = extra, images = shots.slice(0, 5);
    void runJob({ label: `Base de conhecimento: ${client.name}`, kind: "profile", target: client.id, href: `cliente-${client.id}` }, async (step) => {
      try {
        step("Lendo documentos, fotos e referências do cliente…");
        const k = await loadKnowledge(p.db!, client, contents.data);
        const docIds = k.files.filter((f) => (f.kind === "DOCUMENT" || f.kind === "BRAND_MANUAL") && f.hasText !== false).map((f) => f.id);
        const texts = (await Promise.all(docIds.map((id) => p.db!.doc(`clients/${client.id}/texts/${id}`).get().then((d) => (d.data() as { text?: string } | undefined)?.text ?? "").catch(() => "")))).filter(Boolean);
        const prepared = (await Promise.all(images.map((f) => optimizeImage(f, 1400).then((r) => r.file).catch(() => f))));
        step("Claude analisando o material e montando as sugestões…");
        const r = await analyzeClientProfile(p.sample!, skills.data, k, { docsText: texts.join("\n\n---\n\n"), extra: text, images: prepared });
        await p.db!.doc(`clients/${client.id}`).update(clean({ profileSuggestion: { ...r, at: now() } }));
        await audit(p.db, p.userId, "client.knowledge.suggest", "Client", `Claude sugeriu ${Object.keys(r.fields).length} campo(s) da base de "${client.name}"`, { clientId: client.id });
        return `${Object.keys(r.fields).length} campo(s) sugeridos — revise em Base de conhecimento.`;
      } catch (e) { throw new Error((e as { code?: string })?.code ? sampleErrorMessage(e) : e instanceof Error ? e.message : sampleErrorMessage(e)); }
    });
    setExtra(""); setShots([]);
  }
  function use(key: string, mode: "replace" | "append") {
    const v = sug?.fields[key as keyof typeof sug.fields] ?? "";
    const cur = form[key]?.trim();
    setForm({ ...form, [key]: mode === "append" && cur ? `${cur}\n${v}` : v });
  }
  function useAllEmpty() {
    if (!sug) return;
    const next = { ...form };
    let n = 0;
    for (const [key, v] of Object.entries(sug.fields)) if (v && !next[key]?.trim()) { next[key] = v; n++; }
    setForm(next);
    if (sug.segment && !basics.segment.trim()) setBasics({ ...basics, segment: sug.segment });
    toast.ok(`${n} campo(s) vazios preenchidos. Revise e clique em Salvar.`);
  }
  async function discard() { await p.db!.doc(`clients/${client.id}`).update({ profileSuggestion: null }).catch((e) => toast.err(dbErrorMessage(e))); }
  const pending = sug ? Object.entries(sug.fields).filter(([key, v]) => v && v.trim() !== (form[key] ?? "").trim()) : [];
  return (
    <Card title="Preencher com Claude" sub="O Claude lê os documentos, o manual da marca, as fotos, as referências e o que você colar ou anexar aqui, e sugere cada campo. Você revisa, edita e salva.">
      <div className="stack-sm">
        <Field label="Material extra (opcional)" id="af-extra" hint="O app não consegue abrir sites: cole aqui o texto do site, a bio e legendas do Instagram, anotações da reunião…">
          <textarea id="af-extra" className="input" rows={4} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Ex.: texto da página “Sobre” do site, bio do Instagram, principais serviços e preços…" />
        </Field>
        <div className="row wrap">
          <label className="btn btn-secondary btn-sm">Anexar prints (site, perfil, posts)<input type="file" accept="image/*" multiple hidden aria-label="Anexar prints para o Claude analisar" onChange={(e) => { setShots([...shots, ...Array.from(e.target.files ?? [])].slice(0, 5)); e.target.value = ""; }} /></label>
          {shots.length > 0 && <span className="small muted">{shots.length} imagem(ns) anexada(s) <button className="link" onClick={() => setShots([])}>remover</button></span>}
          <span className="grow" />
          <Button variant="primary" busy={running} disabled={running || !p.sample} onClick={analyze}>{sug ? "Analisar de novo" : "Analisar e sugerir"}</Button>
        </div>
        {running && <Notice>⏳ O Claude está analisando. Pode sair desta tela: o aviso chega no sino quando terminar.</Notice>}
        {sug && (
          <div className="suggest">
            <div className="row between wrap">
              <div><strong className="small">Sugestões do Claude</strong> <span className="tiny muted">· {fmtDate(sug.at)}</span>{sug.summary && <p className="small muted">{sug.summary}</p>}</div>
              <div className="row wrap">
                {pending.length > 0 && <Button small variant="primary" onClick={useAllEmpty}>Preencher todos os campos vazios</Button>}
                <ConfirmButton small variant="ghost" label="Descartar sugestões" question="Descartar?" confirmLabel="Descartar" onConfirm={discard} />
              </div>
            </div>
            {sug.segment && !basics.segment.trim() && <p className="small">Segmento sugerido: <strong>{sug.segment}</strong> <button className="link" onClick={() => setBasics({ ...basics, segment: sug.segment! })}>usar</button></p>}
            {pending.length === 0 ? <p className="small text-good">✓ Todas as sugestões já estão nos campos. Revise e salve.</p> : (
              <ul className="plain-list suggest-list">
                {pending.map(([key, v]) => {
                  const cur = (form[key] ?? "").trim();
                  return (
                    <li key={key}>
                      <div className="row between wrap"><strong className="small">{label(key)}</strong><span className="tiny muted">{sug.sources[key as keyof typeof sug.sources] ?? ""}</span></div>
                      <p className="small pre">{v}</p>
                      {cur && <p className="tiny muted">Atual: {cur.slice(0, 160)}{cur.length > 160 ? "…" : ""}</p>}
                      <div className="row">
                        <Button small onClick={() => use(key, "replace")}>{cur ? "Substituir" : "Usar"}</Button>
                        {cur && <Button small variant="ghost" onClick={() => use(key, "append")}>Juntar ao atual</Button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {sug.missing.length > 0 && <p className="tiny muted">Sem informação nas fontes: {sug.missing.map((m) => label(m)).join(", ")}. Envie mais material ou preencha à mão.</p>}
          </div>
        )}
      </div>
    </Card>
  );
}
