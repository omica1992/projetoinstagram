import { computeAlerts, DEFAULT_ALERT_OPTIONS, sortAlerts, type ClientSnapshot } from "@mibia/core/alerts";
import { useApp } from "../app";
import { Badge, Card, Empty, Loading } from "../ui/kit";

const SEV = { CRITICAL: { tone: "bad", label: "Urgente" }, WARNING: { tone: "warn", label: "Atenção" }, INFO: { tone: "info", label: "Info" } } as const;

export function Dashboard() {
  const { clients, contents, plans, go } = useApp();
  if (clients.loading || contents.loading) return <Loading stale={clients.stale || contents.stale} />;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const active = clients.data.filter((c) => c.status === "ACTIVE");
  const all = contents.data.filter((c) => c.status !== "ARCHIVED" && active.some((a) => a.id === c.clientId));
  const month = today.slice(0, 7);

  const snapshots: ClientSnapshot[] = active.map((cl) => {
    const mine = all.filter((c) => c.clientId === cl.id);
    const published = mine.filter((c) => c.status === "DONE" && c.date && c.date <= today).map((c) => c.date!).sort();
    return {
      clientId: cl.id,
      clientName: cl.name,
      contractedPostsPerMonth: cl.contractedPostsPerMonth ?? null,
      lastPublishedAt: published.length ? new Date(published[published.length - 1] + "T12:00:00") : null,
      contents: mine.map((c) => ({ id: c.id, title: c.title, status: c.status, plannedDate: c.date ? new Date(c.date + "T12:00:00") : null, scheduled: c.status === "TO_SCHEDULE" || c.status === "DONE" })),
      plans: plans.data.filter((p) => p.clientId === cl.id).map((p) => ({ year: p.year, month: p.month, status: p.status, contentCount: 0 })),
    };
  });
  const alerts = sortAlerts(snapshots.flatMap((s) => computeAlerts(s, { now, ...DEFAULT_ALERT_OPTIONS })));
  const names = new Map(active.map((c) => [c.id, c.name]));
  const late = all.filter((c) => c.date && c.date < today && ["COPY", "DESIGN", "VALIDATION", "APPROVED", "TO_SCHEDULE"].includes(c.status));

  const tiles: { label: string; value: number; tone?: "bad"; go?: string }[] = [
    { label: "Clientes ativos", value: active.length, go: "clientes" },
    { label: "Planejados no mês", value: all.filter((c) => c.date?.startsWith(month)).length, go: "planejamento" },
    { label: "Aguardando criação", value: all.filter((c) => c.status === "COPY").length, go: "producao" },
    { label: "Em design", value: all.filter((c) => c.status === "DESIGN").length, go: "producao" },
    { label: "Aguardando aprovação", value: all.filter((c) => c.status === "VALIDATION").length, go: "producao" },
    { label: "Aprovados a programar", value: all.filter((c) => c.status === "APPROVED" || c.status === "TO_SCHEDULE").length, go: "producao" },
    { label: "Concluídos no mês", value: all.filter((c) => c.status === "DONE" && c.date?.startsWith(month)).length },
    { label: "Atrasados", value: late.length, tone: late.length ? "bad" : undefined, go: "producao" },
  ];

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">{now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1>Painel da operação</h1>
        </div>
      </div>
      <div className="tiles">
        {tiles.map((t) => (
          <button key={t.label} className={"tile" + (t.tone ? " tile-bad" : "")} onClick={() => t.go && go(t.go)} disabled={!t.go}>
            <span className="tile-label">{t.label}</span>
            <span className="tile-value">{t.value}</span>
          </button>
        ))}
      </div>
      <Card title="O que precisa de atenção" sub="Calculado a partir dos dados atuais de cada cliente">
        {active.length === 0 ? (
          <Empty title="Nenhum cliente ativo" action={<button className="btn btn-primary" onClick={() => go("clientes")}>Cadastrar cliente</button>}>Cadastre o primeiro cliente para acompanhar a operação.</Empty>
        ) : alerts.length === 0 ? (
          <p className="muted">Tudo em dia.</p>
        ) : (
          <ul className="alerts">
            {alerts.map((a, i) => (
              <li key={i} className="alert-row">
                <Badge tone={SEV[a.severity].tone}>{SEV[a.severity].label}</Badge>
                <span className="grow">{a.message}</span>
                <a href={"#cliente-" + a.clientId} className="small" onClick={(e) => { e.preventDefault(); go("cliente-" + a.clientId); }}>{names.get(a.clientId)}</a>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
