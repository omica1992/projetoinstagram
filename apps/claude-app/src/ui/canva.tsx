import { useApp } from "../app";
import { canvaBrief, canvaErrorMessage, createInCanva, listBrandKits, type BrandKit } from "../lib/canva";
import { audit, clean, now } from "../lib/data";
import { runJob } from "../lib/jobs";
import type { Content } from "../lib/model";
import { dbErrorMessage } from "../lib/platform";
import { useJobs } from "./jobs";
import { Button, cx, toast } from "./kit";

const { useState, useEffect, useRef } = React;

/**
 * "Criar no Canva": gera o post no Canva com o kit de marca do cliente e o texto exato da copy.
 * O link de edição fica guardado no post. Roda em segundo plano (pode fechar a janela).
 */
export function CanvaButton({ content: c, small = true }: { content: Content; small?: boolean }) {
  const { p, clients } = useApp();
  const client = clients.data.find((x) => x.id === c.clientId);
  const jobs = useJobs();
  const running = jobs.some((j) => j.status === "running" && j.kind === "canva" && j.target === c.id);
  const [choosing, setChoosing] = useState(false);
  const [kits, setKits] = useState<BrandKit[] | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!choosing) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setChoosing(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [choosing]);
  if (!p.mcp || !client) return null;

  async function openChooser() {
    setChoosing(true); setErr("");
    if (kits) return;
    try { setKits(await listBrandKits(p.mcp!)); } catch (e) { setErr(canvaErrorMessage(e)); }
  }
  async function pickKit(k: BrandKit | null) {
    try {
      await p.db!.doc(`clients/${client!.id}`).update({ canvaBrandKit: k ? { id: k.id, name: k.name } : null, updatedAt: now() });
      await audit(p.db, p.userId, "client.canva.kit", "Client", `Kit do Canva de "${client!.name}": ${k?.name ?? "nenhum"}`, { clientId: client!.id });
    } catch (e) { toast.err(dbErrorMessage(e)); }
  }
  function create(kitId?: string | null) {
    if (!c.copy) return toast.err("Gere ou escreva o texto do post antes de criar no Canva.");
    setChoosing(false);
    const pieces = c.format === "CAROUSEL" ? Math.max(1, Math.min(10, c.copy.slides?.length ?? 1)) : c.format === "STORIES" ? Math.max(1, Math.min(5, c.copy.stories?.length ?? 1)) : 1;
    const brief = canvaBrief(c, c.copy, client!.name, pieces, note.trim());
    void runJob({ label: `Canva: ${c.title}`, kind: "canva", target: c.id, href: `producao-${c.id}` }, async (step) => {
      step("Pedindo o design ao Canva…");
      try {
        const d = await createInCanva(p.mcp!, { brief, brandKitId: kitId ?? undefined, format: c.format }, step);
        const url = d.edit_url || d.url;
        await p.db!.doc(`contents/${c.id}`).update(clean({ canva: { designId: d.id, url, at: now(), by: p.userId, brandKitId: kitId ?? null }, updatedAt: now() }));
        await audit(p.db, p.userId, "content.canva", "Content", `Design criado no Canva para "${c.title}"`, { entityId: c.id, clientId: c.clientId });
        return "pronto no Canva — abra o post para editar lá.";
      } catch (e) { throw new Error(canvaErrorMessage(e)); }
    });
    setNote("");
  }
  const kit = client.canvaBrandKit;
  return (
    <span className="canva-wrap" ref={box}>
      {c.canva?.url && /^https:\/\//.test(c.canva.url) && <a className={cx("btn btn-secondary", small && "btn-sm")} href={c.canva.url} target="_blank" rel="noreferrer noopener">Abrir no Canva ↗</a>}
      {p.canWrite && <Button small={small} busy={running} disabled={running} onClick={openChooser}>{running ? "Criando no Canva…" : c.canva ? "Criar de novo no Canva" : "Criar no Canva"}</Button>}
      {choosing && (
        <div className="canva-pop" role="dialog" aria-label="Criar no Canva">
          <strong className="small">Criar no Canva</strong>
          <p className="tiny muted">O Canva monta o post com o kit de marca e o texto exato da copy. Depois você edita lá (fotos, elementos, ajustes) e baixa a arte.</p>
          <label className="small" htmlFor={"ck-" + c.id}>Kit de marca de {client.name}</label>
          {err ? <p className="tiny text-bad">{err}</p> : !kits ? <p className="tiny muted">Carregando kits do Canva…</p> : (
            <select id={"ck-" + c.id} className="input input-sm" value={kit?.id ?? ""} onChange={(e) => void pickKit(kits.find((k) => k.id === e.target.value) ?? null)}>
              <option value="">Sem kit (cores e fontes pelo texto)</option>
              {kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          )}
          <input className="input input-sm" aria-label="Orientação para o Canva" placeholder="Orientação opcional (ex.: foto de pessoas no escritório)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row">
            <Button small variant="primary" disabled={!kits && !err} onClick={() => create(kit?.id)}>Criar{kit ? ` com o kit ${kit.name}` : ""}</Button>
            <Button small variant="ghost" onClick={() => setChoosing(false)}>Cancelar</Button>
          </div>
          <p className="tiny muted">A escolha do kit fica salva no cliente. O Canva pode levar 1–2 minutos; você recebe um aviso quando terminar.</p>
        </div>
      )}
    </span>
  );
}
