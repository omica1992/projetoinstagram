import { useDoc } from "../lib/data";
import type { AgencyLesson } from "../lib/audit";
import { useApp } from "../app";
import { useCollection } from "../lib/data";
import type { AuditEntry } from "../lib/model";
import { Card, ConfirmButton, Loading, toast } from "../ui/kit";
import { fmtDateTime } from "../ui/kit";
import { dbErrorMessage } from "../lib/platform";
import { StorageMeter } from "./clients";
import { applyTitleFont } from "../app";
import { readFontMeta } from "../lib/fonts";
import { assetErrorMessage, uploadAsset } from "../lib/files";

export function SettingsPage() {
  const { p, name } = useApp();
  const log = useCollection<AuditEntry>(p.db, "audit", undefined, ["at", "desc"]);
  async function prune() {
    // Mantém os 1.000 registros mais recentes (o banco da página comporta 25 mil documentos)
    try {
      const old = log.data.slice(1000);
      for (const e of old) await p.db!.doc(`audit/${e.id}`).delete();
      toast.ok(`${old.length} registro(s) antigos removidos.`);
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  return (
    <div className="stack">
      <TitleFontCard />
      <AgencyMemoryCard />
      <div className="page-head"><div><h1>Equipe e registros</h1><p className="muted">Quem pode fazer o quê, e tudo o que foi feito na plataforma.</p></div></div>
      <div className="grid-2">
        <Card title="Níveis de acesso" sub="Definidos no botão Compartilhar desta página, no claude.ai">
          <dl className="brief small">
            <dt>Proprietário e Editores</dt><dd>Tudo: clientes, planejamentos, produção, envio de arquivos, edição e publicação de Skills.</dd>
            <dt>Colaboradores</dt><dd>Usam a plataforma e alteram dados (clientes, planejamentos, cards, aprovações). Não enviam arquivos nem publicam Skills.</dd>
            <dt>Leitores e comentaristas</dt><dd>Só consultam.</dd>
          </dl>
          <p className="small muted" style={{ marginTop: 8 }}>Seu nível: <strong>{p.isOwner ? "Proprietário" : p.canAdmin ? "Editor" : p.canWrite ? "Colaborador" : "Leitura"}</strong>.</p>
          <p className="small muted">A IA usa o Claude de quem estiver usando a página, dentro dos limites do plano dessa pessoa. Cada pessoa autoriza o uso na primeira vez.</p>
        </Card>
        <Card title="Limites desta versão">
          <ul className="list small">
            <li>Nada roda sozinho em segundo plano: alertas são calculados quando o painel é aberto; análises e gerações acontecem quando alguém pede.</li>
            <li>Publicação nas redes, coleta de métricas e edição de vídeo exigem um servidor e ficam fora desta versão.</li>
            <li>Um cliente com acesso só ao próprio conteúdo precisa de uma página separada.</li>
            <li>Arquivos de até 20 MB; imagens são otimizadas no envio para render mais espaço.</li>
          </ul>
          <div style={{ marginTop: 10 }}><StorageMeter /></div>
        </Card>
      </div>
      <Card title="Registro de atividades" sub="Quem criou, aprovou, rejeitou e o que foi pedido ao Claude" actions={p.canAdmin && log.data.length > 1000 && <ConfirmButton small label="Limpar antigos" question="Manter só os 1.000 mais recentes?" confirmLabel="Limpar" onConfirm={prune} />}>
        {log.loading ? <Loading stale={log.stale} /> : log.data.length === 0 ? <p className="muted">Nenhuma atividade ainda.</p> : (
          <div className="table-wrap">
            <table className="table small">
              <thead><tr><th>Quando</th><th>Quem</th><th>O quê</th></tr></thead>
              <tbody>{log.data.slice(0, 200).map((e) => <tr key={e.id}><td className="mono nowrap">{fmtDateTime(e.at)}</td><td className="nowrap">{name(e.by)}</td><td>{e.summary}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Fonte dos títulos da plataforma (Azo Sans, da identidade da Mibia). A fonte é licenciada: só a equipe envia o arquivo. */
function TitleFontCard() {
  const { p } = useApp();
  const [fonts, setFonts] = React.useState<{ url: string; assetId: string; weight: number; style: string; name: string }[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { void p.db?.doc("settings/appearance").get().then((d) => setFonts(((d.data() as { titleFonts?: never[] } | undefined)?.titleFonts) ?? [])).catch(() => setFonts([])); }, [p.db]);
  async function upload(list: FileList | null) {
    if (!list?.length || !p.assets || !p.db) return;
    setBusy(true);
    try {
      const added = [];
      for (const f of Array.from(list)) {
        const meta = await readFontMeta(f, f.name);
        const up = await uploadAsset(p.assets, f);
        added.push({ url: up.url, assetId: up.id, weight: meta.weight, style: meta.style, name: f.name });
      }
      const next = [...(fonts ?? []), ...added];
      await p.db.doc("settings/appearance").set({ titleFonts: next });
      setFonts(next);
      await applyTitleFont(p.db);
      toast.ok("Fonte dos títulos aplicada.");
    } catch (e) { toast.err(assetErrorMessage(e, "a fonte") ?? dbErrorMessage(e)); } finally { setBusy(false); }
  }
  async function clear() {
    if (!p.db) return;
    await p.db.doc("settings/appearance").set({ titleFonts: [] });
    setFonts([]); toast.ok("Os títulos voltam para Poppins depois de recarregar a página.");
  }
  return (
    <Card title="Fonte dos títulos" sub="A identidade da Mibia usa Azo Sans nos títulos. Ela é licenciada: envie os arquivos (.otf, .ttf ou .woff) — sem eles, os títulos usam Poppins.">
      <div className="stack-sm">
        <h2 style={{ fontSize: "1.4rem" }}>Social Mibia — títulos assim</h2>
        <p className="small muted">{fonts?.length ? `Azo Sans ativa: ${fonts.map((f) => `${f.name} (${f.weight}${f.style === "italic" ? " itálico" : ""})`).join(", ")}` : "Usando Poppins nos títulos."}</p>
        {p.canWrite && p.assets && (
          <div className="row wrap">
            <label className={"btn btn-secondary btn-sm" + (busy ? " is-busy" : "")}>{busy ? "Enviando…" : "Enviar arquivos da Azo Sans"}<input type="file" accept=".otf,.ttf,.woff,.woff2" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} /></label>
            {fonts?.length ? <ConfirmButton small variant="ghost" label="Voltar para Poppins" question="Remover a Azo Sans dos títulos?" confirmLabel="Remover" onConfirm={clear} /> : null}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Memória da agência: regras gerais que as auditorias registraram (valem para todos os clientes). */
function AgencyMemoryCard() {
  const { p } = useApp();
  const mem = useDoc<{ lessons?: AgencyLesson[] }>(p.db, "settings/memory");
  const list = [...(mem.data?.lessons ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || b.weight - a.weight);
  async function toggle(id: string) {
    const next = (mem.data?.lessons ?? []).map((x) => (x.id === id ? { ...x, active: !x.active } : x));
    try { await p.db!.doc("settings/memory").set({ lessons: next }); } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  return (
    <Card title="Memória da agência" sub="Lições que as auditorias de texto e arte registraram para não repetir erros. Valem para todos os clientes; as específicas de cada cliente ficam em Clientes › Aprendizados.">
      {list.length === 0 ? <p className="small muted">Ainda sem lições. Elas aparecem conforme o Claude cria e audita conteúdos.</p> : (
        <ul className="plain-list small memory-list">
          {list.map((x) => (
            <li key={x.id} className={x.active ? "" : "pref-off"}>
              <span className="badge">{x.area === "copy" ? "texto" : "arte"}</span>
              <span className="grow">{x.text}</span>
              <span className="tiny muted">{x.weight > 1 ? `×${x.weight}` : ""}</span>
              {p.canWrite && <button className="link small" onClick={() => void toggle(x.id)}>{x.active ? "Desativar" : "Reativar"}</button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
