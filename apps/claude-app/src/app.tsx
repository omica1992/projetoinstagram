import { JobsMenu } from "./ui/jobs";
import { initPlatform, type Platform } from "./lib/platform";
import { useCollection, type Live } from "./lib/data";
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

const NAV = [
  { hash: "", label: "Painel", match: (h: string) => h === "" },
  { hash: "clientes", label: "Clientes", match: (h: string) => h === "clientes" || h.startsWith("cliente-") },
  { hash: "planejamento", label: "Planejamento", match: (h: string) => h === "planejamento" || h.startsWith("plano-") },
  { hash: "producao", label: "Produção", match: (h: string) => h === "producao" },
  { hash: "skills", label: "Skills", match: (h: string) => h === "skills" || h.startsWith("skill-") },
  { hash: "ajustes", label: "Equipe e registros", match: (h: string) => h === "ajustes" },
];

export function App() {
  const [p, setP] = useState<Platform | null>(null);
  useEffect(() => { void initPlatform().then(setP); }, []);
  const [hash, go] = useHash();
  const db = p?.db ?? null;
  const clients = useCollection<Client>(db, "clients", undefined, ["name", "asc"]);
  const plans = useCollection<Plan>(db, "plans");
  const contents = useCollection<Content>(db, "contents");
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

  const state: AppState = { p, clients, plans, contents, skills, go, name };
  let page: React.ReactNode;
  if (!p.db) page = <Notice tone="warn">Esta página precisa ser aberta no claude.ai, com login, para acessar os dados da agência.</Notice>;
  else if (hash === "clientes") page = <ClientsPage />;
  else if (hash.startsWith("cliente-")) page = <ClientDetail id={hash.slice(8)} />;
  else if (hash === "planejamento") page = <PlansPage />;
  else if (hash.startsWith("plano-")) page = <PlanDetail id={hash.slice(6)} />;
  else if (hash === "producao") page = <ProductionPage />;
  else if (hash.startsWith("producao-")) page = <ProductionPage openId={hash.slice(9)} />;
  else if (hash === "skills") page = <SkillsPage />;
  else if (hash.startsWith("skill-")) page = <SkillDetail slug={hash.slice(6)} />;
  else if (hash === "ajustes") page = <SettingsPage />;
  else page = <Dashboard />;

  return (
    <Ctx.Provider value={state}>
      <div className="shell">
        <header className="topbar">
          <a className="brand" href="#" onClick={(e) => { e.preventDefault(); go(""); }}>
            <span className="brand-mark" aria-hidden="true">M</span>
            <span><strong>Mibia</strong> <span className="muted">Marketing</span></span>
          </a>
          <nav className="nav" aria-label="Principal">
            {NAV.map((n) => (
              <a key={n.label} href={"#" + n.hash} className={cx("nav-link", n.match(hash) && "nav-on")} onClick={(e) => { e.preventDefault(); go(n.hash); }}>{n.label}</a>
            ))}
          </nav>
          <JobsMenu go={go} />
          {!p.sample && <span className="badge badge-warn" title="O Claude não está disponível nesta visualização">IA indisponível</span>}
        </header>
        <main className="main">
          {!p.canWrite && p.db && <Notice tone="info">Você tem acesso só de leitura. Peça ao responsável para compartilhar como Colaborador para editar.</Notice>}
          {page}
        </main>
      </div>
      <Toaster />
    </Ctx.Provider>
  );
}
