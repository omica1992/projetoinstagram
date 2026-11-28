import { NotificationCenter } from "./ui/notifications";
import { CalendarPage } from "./pages/calendar";
import { ICONS } from "./lib/icons";
import { MIBIA_SYMBOL_COLOR, MIBIA_SYMBOL_WHITE } from "./lib/brand-assets";
import { initPlatform, type Platform } from "./lib/platform";
import { useCollection, useDoc, type Live } from "./lib/data";
import { CONFIG_ID, inScope, levelOf, scopeOf, type Access, type AccessConfig, type Member, type Scope } from "./lib/access";
import { UsersPage } from "./pages/users";
import { ApprovalsPage, PortalHome, BlockedScreen } from "./pages/portal";
import type { Client, Content, Plan, Skill } from "./lib/model";
import { cx, Loading, Notice, Toaster } from "./ui/kit";
import { Dashboard } from "./pages/dashboard";
import { ClientsPage, ClientDetail } from "./pages/clients";
import { PlansPage, PlanDetail } from "./pages/plans";
import { ProductionPage } from "./pages/production";
import { SkillsPage, SkillDetail } from "./pages/skills";
import { SettingsPage } from "./pages/settings";

const { createContext, useContext, useEffect, useState, useCallback } = React;

export interface AppState {
  p: Platform;
  clients: Live<Client[]>;
  plans: Live<Plan[]>;
  contents: Live<Content[]>;
  skills: Live<Skill[]>;
  go: (hash: string) => void;
  name: (id?: string | null) => string;
  /** Regras de acesso de quem está vendo (clientes vinculados, portal do cliente, gestão de usuários) */
  scope: Scope;
  /** Plataforma sem as restrições do portal (o cliente aprova/comenta com o nível real dele) */
  realP: Platform;
}

const Ctx = createContext<AppState | null>(null);
export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("fora do App");
  return v;
}

function useHash() {
  const [hash, setHash] = useState(() => location.hash.replace(/^#/, ""));
  useEffect(() => {
    const on = () => setHash(location.hash.replace(/^#/, ""));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((h: string) => {
    if (location.hash.replace(/^#/, "") === h) return;
    location.hash = h;
    window.scrollTo(0, 0);
  }, []);
  return [hash, go] as const;
}

const PORTAL_NAV = [
  { hash: "", label: "Início", icon: "chart-column", match: (h: string) => h === "" },
  { hash: "aprovacoes", label: "Aprovações", icon: "list-checks", match: (h: string) => h === "aprovacoes" },
  { hash: "planejamento", label: "Planejamento", icon: "clipboard-list", match: (h: string) => h === "planejamento" || h.startsWith("plano-") },
  { hash: "calendario", label: "Calendário", icon: "calendar", match: (h: string) => h === "calendario" },
];

const NAV = [
  { hash: "", label: "Painel", icon: "chart-column", match: (h: string) => h === "" },
  { hash: "clientes", label: "Clientes", icon: "users", match: (h: string) => h === "clientes" || h.startsWith("cliente-") },
  { hash: "planejamento", label: "Planejamento", icon: "clipboard-list", match: (h: string) => h === "planejamento" || h.startsWith("plano-") },
  { hash: "calendario", label: "Calendário", icon: "calendar", match: (h: string) => h === "calendario" },
  { hash: "producao", label: "Produção", icon: "list-checks", match: (h: string) => h === "producao" || h.startsWith("producao-") },
  { hash: "skills", label: "Skills", icon: "sparkles", match: (h: string) => h === "skills" || h.startsWith("skill-") },
  { hash: "ajustes", label: "Equipe e registros", icon: "settings", match: (h: string) => h === "ajustes" },
];
const USERS_NAV = { hash: "usuarios", label: "Usuários e permissões", icon: "users", match: (h: string) => h === "usuarios" };

/** Carrega os arquivos da Azo Sans guardados em Ajustes (sem eles, os títulos usam Poppins). */
export async function applyTitleFont(db: NonNullable<Platform["db"]>) {
  try {
    const d = (await db.doc("settings/appearance").get()).data() as { titleFonts?: { url: string; weight: number; style: string }[] } | undefined;
    await Promise.all((d?.titleFonts ?? []).map(async (f) => {
      try { const face = new FontFace("Azo Sans", `url(${f.url})`, { weight: String(f.weight), style: f.style || "normal" }); document.fonts.add(await face.load()); } catch { /* arquivo inválido */ }
    }));
  } catch { /* sem configuração */ }
}

/** Símbolo original da Mibia (arquivo da marca, proporção preservada). */
export function MibiaMark({ className, variant = "white" }: { className?: string; variant?: "white" | "color" }) {
  return <img className={className} src={variant === "white" ? MIBIA_SYMBOL_WHITE : MIBIA_SYMBOL_COLOR} alt="" aria-hidden="true" />;
}
function NavIcon({ name }: { name: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name]?.svg ?? "" }} />;
}

export function App() {
  const [p, setP] = useState<Platform | null>(null);
  useEffect(() => { void initPlatform().then(setP); }, []);
  // Fonte dos títulos da marca (Azo Sans), enviada em Ajustes: registrada para todo o app
  useEffect(() => { if (p?.db) void applyTitleFont(p.db); }, [p?.db]);
  const [hash, go] = useHash();
  const db = p?.db ?? null;
  const allClients = useCollection<Client>(db, "clients", undefined, ["name", "asc"]);
  const allPlans = useCollection<Plan>(db, "plans");
  const allContents = useCollection<Content>(db, "contents");
  const myAccess = useDoc<Access>(db, p?.userId ? `access/${p.userId}` : null);
  const accessConfig = useDoc<AccessConfig>(db, `access/${CONFIG_ID}`);
  // Registro de acesso: cada pessoa marca o próprio último acesso (aparece em Usuários e permissões)
  useEffect(() => {
    if (!p?.db || !p.userId) return;
    const ref = p.db.doc(`members/${p.userId}`);
    void ref.get().then((d) => {
      const cur = d.data() as Partial<Member> | undefined;
      const at = new Date().toISOString(), level = levelOf(p);
      if (cur && cur.firstSeen && cur.level === level && cur.lastSeen && Date.now() - Date.parse(cur.lastSeen) < 30 * 60_000) return;
      return ref.set({ firstSeen: cur?.firstSeen || at, lastSeen: at, level });
    }).catch(() => { /* sem permissão de registrar: segue sem */ });
  }, [p?.db, p?.userId]);
  const scope = p ? scopeOf(p, myAccess.data, accessConfig.data) : scopeOf({ isOwner: false, canAdmin: false, canWrite: false, userId: null }, null, null);
  const only = <T extends { clientId: string }>(l: Live<T[]>): Live<T[]> => (scope.allClients ? l : { ...l, data: l.data.filter((x) => inScope(scope, x.clientId)) });
  const clients: Live<Client[]> = scope.allClients ? allClients : { ...allClients, data: allClients.data.filter((c) => scope.clientIds.has(c.id)) };
  const plans = only(allPlans);
  const contents = only(allContents);
  const skills = useCollection<Skill>(db, "skills", undefined, ["name", "asc"]);

  // Nomes das pessoas (só ids ficam salvos; nomes são resolvidos na hora)
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!p?.user) return;
    const ids = new Set<string>();
    contents.data.forEach((c) => { c.assigneeId && ids.add(c.assigneeId); c.approvals?.forEach((a) => a.by && ids.add(a.by)); c.comments?.forEach((m) => m.by && ids.add(m.by)); });
    const missing = [...ids].filter((id) => !(id in names));
    if (!missing.length) return;
    void p.user.profiles(missing).then((ps: Record<string, { name: string }>) => {
      setNames((n) => ({ ...n, ...Object.fromEntries(missing.map((id) => [id, ps[id]?.name || "Alguém"])) }));
    }).catch(() => {});
  }, [p, contents.data]);
  const name = useCallback((id?: string | null) => (id ? (id === p?.userId ? "Você" : names[id] ?? "…") : "—"), [names, p]);

  if (!p) return <div className="boot"><Loading label="Conectando ao Claude…" /></div>;
  if (p.db && p.userId && !scope.admin && (myAccess.loading || accessConfig.loading)) return <div className="boot"><Loading label="Verificando seu acesso…" /></div>;

  // No portal do cliente a interface é só de consulta; aprovar e comentar usam o nível real (realP)
  const viewP: Platform = scope.portal ? { ...p, canWrite: false, canAdmin: false, assets: null, sample: null, mcp: null } : p;
  const state: AppState = { p: viewP, realP: p, clients, plans, contents, skills, go, name, scope };
  const portalRoutes = ["", "aprovacoes", "planejamento", "calendario"];
  let page: React.ReactNode;
  if (!p.db) page = <Notice tone="warn">Esta página precisa ser aberta no claude.ai, com login, para acessar os dados da agência.</Notice>;
  else if (!scope.allowed) page = <BlockedScreen reason={scope.reason!} />;
  else if (scope.portal && !portalRoutes.includes(hash) && !hash.startsWith("plano-")) page = <PortalHome />;
  else if (scope.portal && hash === "") page = <PortalHome />;
  else if (hash === "aprovacoes") page = <ApprovalsPage />;
  else if (hash === "usuarios") page = scope.admin ? <UsersPage /> : <Notice tone="warn">Só o Proprietário e os Editores gerenciam usuários.</Notice>;
  else if (hash === "clientes") page = <ClientsPage />;
  else if (hash.startsWith("cliente-")) page = <ClientDetail id={hash.slice(8)} />;
  else if (hash === "planejamento") page = <PlansPage />;
  else if (hash.startsWith("plano-")) page = <PlanDetail id={hash.slice(6)} />;
  else if (hash === "producao") page = <ProductionPage />;
  else if (hash.startsWith("producao-")) page = <ProductionPage openId={hash.slice(9)} />;
  else if (hash === "calendario") page = <CalendarPage />;
  else if (hash === "skills") page = <SkillsPage />;
  else if (hash.startsWith("skill-")) page = <SkillDetail slug={hash.slice(6)} />;
  else if (hash === "ajustes") page = <SettingsPage />;
  else page = <Dashboard />;

  return (
    <Ctx.Provider value={state}>
      <div className="shell">
        <aside className="sidebar">
          <a className="brand" href="#" onClick={(e) => { e.preventDefault(); go(""); }} aria-label="Social Mibia — Painel">
            <MibiaMark className="brand-mark" />
            <span className="brand-name"><span className="wordmark"><span className="wm-social">social</span> <span className="wm-mibia">mibia</span></span><small>marketing com IA</small></span>
          </a>
          <nav className="nav" aria-label="Principal">
            <span className="nav-label">Operação</span>
            {(!scope.allowed ? [] : scope.portal ? PORTAL_NAV : scope.admin ? [...NAV, USERS_NAV] : NAV).map((n) => (
              <a key={n.label} href={"#" + n.hash} className={cx("nav-link", n.match(hash) && "nav-on")} aria-current={n.match(hash) ? "page" : undefined} onClick={(e) => { e.preventDefault(); go(n.hash); }}><NavIcon name={n.icon} />{n.label}</a>
            ))}
          </nav>
          <div className="side-foot">
            {!scope.portal && <span className={cx("ai-dot", !p.sample && "ai-off")}>{p.sample ? "Claude conectado" : "IA indisponível nesta visualização"}</span>}
            <span>Mibia Digital · {new Date().getFullYear()}</span>
          </div>
        </aside>
        <div className="workspace">
          <div className="utilbar">
            {!scope.portal && scope.allowed && <NotificationCenter go={go} />}
          </div>
          <main className="main">
            {!p.canWrite && p.db && scope.allowed && <Notice tone="info">Você tem acesso só de leitura{scope.portal ? " (pode ver, mas não aprovar). Peça à agência acesso de Colaborador para aprovar e comentar" : ". Peça ao responsável para compartilhar como Colaborador para editar"}.</Notice>}
            {page}
          </main>
        </div>
      </div>
      <Toaster />
    </Ctx.Provider>
  );
}
