import { useApp } from "../app";
import { useCollection } from "../lib/data";
import type { AuditEntry } from "../lib/model";
import { Card, ConfirmButton, Loading, toast } from "../ui/kit";
import { fmtDateTime } from "../ui/kit";
import { dbErrorMessage } from "../lib/platform";
import { StorageMeter } from "./clients";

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
