import { useApp } from "../app";
import { CONFIG_ID, KIND_LABEL, LEVEL_CAN, LEVEL_LABEL, STATUS_LABEL, type Access, type AccessConfig, type AccessKind, type AccessStatus, type Level, type Member } from "../lib/access";
import { audit, clean, now, useCollection, useDoc } from "../lib/data";
import { dbErrorMessage } from "../lib/platform";
import { ClientAvatar } from "../ui/avatar";
import { Badge, Card, cx, Empty, Loading, Notice, toast } from "../ui/kit";

const { useState, useEffect, useRef } = React;

interface Person { name: string; avatarUrl: string; guest: boolean; roles: readonly string[] | null }

/** Nível no compartilhamento do claude.ai: pela lista de papéis (quando a plataforma informa) ou pelo registro da própria pessoa. */
function levelFrom(roles: readonly string[] | null | undefined, fallback: Level): Level {
  if (!roles?.length) return fallback;
  if (roles.includes("owner")) return "owner";
  if (roles.includes("editor") || roles.includes("manager")) return "editor";
  if (roles.includes("contributor")) return "collab";
  if (roles.includes("viewer")) return "reader";
  return fallback;
}

function ago(iso?: string) {
  if (!iso) return "—";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 2) return "agora";
  if (m < 60) return `há ${m} min`;
  if (m < 1440) return `há ${Math.round(m / 60)} h`;
  return new Date(iso).toLocaleDateString("pt-BR");
}

/**
 * Usuários e permissões (Proprietário e Editores).
 * Quem entra pela primeira vez aparece aqui como Pendente; o administrador libera, define se é da equipe ou do cliente
 * e quais clientes a pessoa vê. Convites e nível (Editor, Colaborador, Leitor) ficam no botão Compartilhar do claude.ai.
 */
export function UsersPage() {
  const { p, clients } = useApp();
  const members = useCollection<Member>(p.db, "members");
  const access = useCollection<Access>(p.db, "access");
  const config = useDoc<AccessConfig>(p.db, `access/${CONFIG_ID}`);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [q, setQ] = useState("");
  const [fStatus, setFStatus] = useState<AccessStatus | "">("");
  const [fKind, setFKind] = useState<AccessKind | "">("");
  const [fClient, setFClient] = useState("");
  const rolesAsked = useRef(false);

  const ids = members.data.map((m) => m.id).sort().join(",");
  useEffect(() => {
    if (!p.user || !ids) return;
    const list = ids.split(",");
    void p.user.profiles(list).then((ps: Record<string, Person>) => setPeople((x) => {
      const next = { ...x };
      for (const id of list) next[id] = { ...ps[id], roles: x[id]?.roles ?? null };
      return next;
    })).catch(() => {});
    // Papéis no compartilhamento: uma consulta só (a plataforma limita)
    if (!rolesAsked.current && p.canAdmin) {
      rolesAsked.current = true;
      void p.user.profiles(list.slice(0, 32), { roles: true }).then((ps: Record<string, Person>) => setPeople((x) => {
        const next = { ...x };
        for (const id of list.slice(0, 32)) if (ps[id]) next[id] = { ...(next[id] ?? ps[id]), roles: ps[id].roles };
        return next;
      })).catch(() => {});
    }
  }, [p.user, ids]);

  if (members.loading || access.loading) return <Loading stale={members.stale} />;
  const accessOf = (id: string) => access.data.find((a) => a.id === id);
  const requireApproval = config.data?.requireApproval ?? true;

  async function setConfig(next: boolean) {
    try {
      await p.db!.doc(`access/${CONFIG_ID}`).set({ requireApproval: next });
      await audit(p.db, p.userId, "access.config", "Access", next ? "Novos acessos passam a aguardar liberação" : "Novos acessos entram direto (como equipe, todos os clientes)");
      toast.ok("Configuração salva.");
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  async function save(m: Member, who: string, patch: Partial<Access>) {
    // Lê o registro atual do banco (não da tela), para mudanças seguidas não se sobrescreverem
    const cur = ((await p.db!.doc(`access/${m.id}`).get().catch(() => null))?.data() as Access | undefined) ?? accessOf(m.id);
    const next: Omit<Access, "id"> = { status: cur?.status ?? "PENDING", kind: cur?.kind ?? "TEAM", clientIds: cur?.clientIds ?? [], ...patch, updatedAt: now(), updatedBy: p.userId };
    if (next.kind === "CLIENT" && next.status === "ACTIVE" && !next.clientIds.length) toast.info("Usuário do cliente precisa de pelo menos um cliente vinculado para entrar.");
    try {
      await p.db!.doc(`access/${m.id}`).set(clean(next) as unknown as Record<string, unknown>);
      const what = patch.status ? `status ${STATUS_LABEL[patch.status]}` : patch.kind ? `tipo ${KIND_LABEL[patch.kind]}` : `clientes: ${next.clientIds.map((id) => clients.data.find((c) => c.id === id)?.name ?? id).join(", ") || "todos"}`;
      await audit(p.db, p.userId, "access.update", "Access", `${who}: ${what}`, { entityId: m.id });
      toast.ok("Permissões atualizadas.");
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }

  const rows = members.data.map((m) => {
    const person = people[m.id];
    const level = levelFrom(person?.roles, m.level);
    const admin = level === "owner" || level === "editor";
    const a = accessOf(m.id);
    return { m, person, level, admin, a, status: admin ? "ACTIVE" as AccessStatus : a?.status ?? "PENDING", kind: admin ? "TEAM" as AccessKind : a?.kind ?? "TEAM", who: m.id === p.userId ? "Você" : person?.name || "Pessoa sem nome visível" };
  }).filter((r) => (!q || r.who.toLowerCase().includes(q.toLowerCase()))
    && (!fStatus || r.status === fStatus) && (!fKind || r.kind === fKind)
    && (!fClient || r.admin || !r.a?.clientIds?.length || r.a.clientIds.includes(fClient)))
    .sort((x, y) => (x.status === "PENDING" ? 0 : 1) - (y.status === "PENDING" ? 0 : 1) || (y.m.lastSeen ?? "").localeCompare(x.m.lastSeen ?? ""));
  const pending = members.data.filter((m) => !accessOf(m.id) && levelFrom(people[m.id]?.roles, m.level) !== "owner" && levelFrom(people[m.id]?.roles, m.level) !== "editor").length;

  return (
    <div className="stack">
      <div className="page-head"><div><h1>Usuários e permissões</h1><p className="muted">Quem acessa o Social Mibia, o que cada pessoa pode fazer e quais clientes ela vê.</p></div></div>
      {pending > 0 && <Notice tone="warn"><strong>{pending} {pending === 1 ? "pessoa aguarda" : "pessoas aguardam"} liberação.</strong> Defina o tipo, os clientes e mude o status para Ativo.</Notice>}

      <div className="grid-2 users-top">
        <Card title="Como adicionar pessoas">
          <ol className="users-steps small">
            <li>No claude.ai, abra o menu <strong>Compartilhar</strong> desta página e convide a pessoa pelo e-mail, escolhendo o nível (Editor, Colaborador ou Leitor). Só quem é Proprietário convida: não existe cadastro aberto.</li>
            <li>A pessoa entra com a conta claude.ai dela. Na primeira vez, aparece aqui como <strong>Pendente</strong>.</li>
            <li>Aqui você libera o acesso, diz se é da <strong>equipe</strong> ou do <strong>cliente</strong> e escolhe os clientes que ela vê.</li>
          </ol>
          <label className="row users-toggle">
            <input type="checkbox" checked={requireApproval} onChange={(e) => void setConfig(e.target.checked)} />
            <span className="small"><strong>Novos acessos aguardam liberação</strong><br /><span className="muted">Desligado, quem recebe o link já entra como equipe vendo todos os clientes.</span></span>
          </label>
        </Card>
        <Card title="Níveis de acesso" sub="Definidos ao compartilhar no claude.ai">
          <ul className="plain-list level-list">
            {(Object.keys(LEVEL_LABEL) as Level[]).map((l) => <li key={l}><Badge tone={l === "owner" || l === "editor" ? "accent" : undefined}>{l === "owner" ? "Proprietário e Editores" : LEVEL_LABEL[l]}</Badge><span className="small muted">{LEVEL_CAN[l]}</span></li>).filter((_, i) => i !== 1)}
            <li><Badge tone="warn">Usuário do cliente</Badge><span className="small muted">Entra numa interface simples: Início, Aprovações, Planejamento e Calendário, só dos clientes vinculados. Para aprovar e comentar precisa ser Colaborador.</span></li>
          </ul>
        </Card>
      </div>

      <div className="row wrap">
        <input className="input grow" aria-label="Buscar pessoa" placeholder="Buscar por nome" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input input-narrow" aria-label="Filtrar status" value={fStatus} onChange={(e) => setFStatus(e.target.value as AccessStatus | "")}><option value="">Todos os status</option>{Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className="input input-narrow" aria-label="Filtrar tipo" value={fKind} onChange={(e) => setFKind(e.target.value as AccessKind | "")}><option value="">Equipe e clientes</option>{Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className="input input-narrow" aria-label="Filtrar cliente" value={fClient} onChange={(e) => setFClient(e.target.value)}><option value="">Todos os clientes</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>

      {p.user && <AddPerson known={new Set(members.data.map((m) => m.id))} />}

      {rows.length === 0 ? <Empty title="Ninguém por aqui">{members.data.length ? "Ajuste os filtros." : "As pessoas aparecem aqui quando abrem o Social Mibia pela primeira vez."}</Empty> : (
        <div className="table-wrap">
          <table className="table users-table">
            <thead><tr><th>Pessoa</th><th>Nível</th><th>Tipo</th><th>Clientes que vê</th><th>Status</th><th>Último acesso</th></tr></thead>
            <tbody>
              {rows.map(({ m, person, level, admin, a, status, kind, who }) => (
                <tr key={m.id} className={cx(status === "PENDING" && "row-pending")}>
                  <td>
                    <span className="client-cell">
                      {person?.avatarUrl ? <img className="avatar avatar-img" src={person.avatarUrl} alt="" width={30} height={30} /> : <ClientAvatar client={{ name: who }} size={30} />}
                      <span><strong className="small">{who}</strong>{person?.guest && <span className="tiny muted"> · convidado de fora</span>}</span>
                    </span>
                  </td>
                  <td>{!m.lastSeen && !person?.roles?.length ? <span className="tiny muted">definido ao compartilhar</span> : <Badge tone={admin ? "accent" : undefined}>{LEVEL_LABEL[level]}</Badge>}</td>
                  <td>
                    {admin ? <span className="small muted">Equipe · acesso total</span> : (
                      <select className="input input-sm" aria-label={`Tipo de ${who}`} value={kind} onChange={(e) => void save(m, who, { kind: e.target.value as AccessKind })}>
                        {Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{admin ? <span className="small muted">Todos</span> : <ClientPicker who={who} value={a?.clientIds ?? []} kind={kind} onChange={(ids) => void save(m, who, { clientIds: ids })} />}</td>
                  <td>
                    {admin ? <Badge tone="good">Ativo</Badge> : (
                      <select className={cx("input input-sm", `status-${status.toLowerCase()}`)} aria-label={`Status de ${who}`} value={status} onChange={(e) => void save(m, who, { status: e.target.value as AccessStatus })}>
                        {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="small muted nowrap">{m.lastSeen ? ago(m.lastSeen) : "ainda não entrou"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="tiny muted">O vínculo de clientes organiza o que cada pessoa vê na interface. Os níveis do compartilhamento (Editor, Colaborador, Leitor) são aplicados pelo próprio claude.ai em cada gravação. Toda mudança aqui fica registrada em Equipe e registros.</p>
    </div>
  );
}

/** Seleção de clientes da pessoa: nenhum marcado = todos (equipe); cliente precisa de pelo menos um. */
function ClientPicker({ who, value, kind, onChange }: { who: string; value: string[]; kind: AccessKind; onChange: (ids: string[]) => void }) {
  const { clients } = useApp();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>(value);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setSel(value), [value.join(",")]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const names = value.map((id) => clients.data.find((c) => c.id === id)?.name).filter(Boolean);
  const label = names.length ? names.join(", ") : kind === "CLIENT" ? "Nenhum — escolha" : "Todos os clientes";
  const changed = sel.slice().sort().join() !== value.slice().sort().join();
  return (
    <div className="cpick" ref={box}>
      <button className={cx("input input-sm cpick-btn", kind === "CLIENT" && !names.length && "text-bad")} aria-label={`Clientes de ${who}`} aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div className="cpick-pop" role="dialog" aria-label={`Clientes de ${who}`}>
          <p className="tiny muted">{kind === "CLIENT" ? "Empresa(s) deste usuário do cliente" : "Deixe tudo desmarcado para ver todos"}</p>
          <div className="cpick-list">
            {clients.data.map((c) => (
              <label key={c.id} className="row cpick-item">
                <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} />
                <ClientAvatar client={c} size={20} /><span className="small">{c.name}</span>
              </label>
            ))}
          </div>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={!changed} onClick={() => { onChange(sel); setOpen(false); }}>Aplicar</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { setSel(value); setOpen(false); }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Pré-cadastro: busca a pessoa na organização e já deixa o acesso definido antes de ela entrar.
 * Necessário para Leitores (que não conseguem registrar o próprio acesso). O convite continua no Compartilhar.
 */
function AddPerson({ known }: { known: Set<string> }) {
  const { p } = useApp();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; name: string; avatarUrl: string }[]>([]);
  async function search(v: string) {
    setQ(v);
    const r = await p.user!.search(v).catch(() => []);
    setHits(v.trim() ? (r as { id: string; name: string; avatarUrl: string }[]).filter((h) => h.id && !known.has(h.id)) : []);
  }
  async function add(h: { id: string; name: string }) {
    try {
      await p.db!.doc(`members/${h.id}`).set({ firstSeen: "", lastSeen: "", level: "reader", addedBy: p.userId });
      await p.db!.doc(`access/${h.id}`).set({ status: "ACTIVE", kind: "TEAM", clientIds: [], updatedAt: now(), updatedBy: p.userId });
      await audit(p.db, p.userId, "access.precreate", "Access", `Acesso pré-cadastrado para ${h.name}`, { entityId: h.id });
      toast.ok(`${h.name} adicionado. Lembre de compartilhar a página com essa pessoa no claude.ai.`);
      setQ(""); setHits([]);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  return (
    <div className="add-person">
      <input className="input" aria-label="Adicionar pessoa da organização" placeholder="Pré-cadastrar alguém da organização (busque pelo nome)" value={q} onChange={(e) => void search(e.target.value)} />
      {hits.length > 0 && (
        <ul className="plain-list add-person-hits">
          {hits.map((h) => (
            <li key={h.id}><button className="feed-row" onClick={() => void add(h)}>
              <img className="avatar avatar-img" src={h.avatarUrl} alt="" width={24} height={24} /><span className="grow-min small">{h.name}</span><span className="tiny muted">Adicionar</span>
            </button></li>
          ))}
        </ul>
      )}
      {q.trim() && hits.length === 0 && <p className="tiny muted">Ninguém novo encontrado. Para alguém de fora da organização, compartilhe a página e a pessoa aparece aqui quando entrar.</p>}
    </div>
  );
}
