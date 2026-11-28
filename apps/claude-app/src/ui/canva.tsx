import { useApp } from "../app";
import { canvaBrief, canvaErrorMessage, createInCanva, listBrandKits, uploadToCanva, type BrandKit } from "../lib/canva";
import { creditText, downloadUrl, searchPhotos, type StockPhoto } from "../lib/unsplash";
import type { SampleFn } from "../lib/platform";
import { audit, clean, now } from "../lib/data";
import { runJob } from "../lib/jobs";
import type { Client, Content } from "../lib/model";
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
  const [stock, setStock] = useState(true);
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
    const useStock = stock;
    void runJob({ label: `Canva: ${c.title}`, kind: "canva", target: c.id, href: `producao-${c.id}` }, async (step) => {
      try { return await canvaForContent(p, client!, c, { kitId, useStock, note: note.trim(), brief, pieces }, step); }
      catch (e) { throw new Error(canvaErrorMessage(e)); }
    });
    setNote("");
  }
  const kit = client.canvaBrandKit;
  return (
    <span className="canva-wrap" ref={box}>
      {c.canva?.photos?.length ? <span className="tiny muted canva-credits">{c.canva.photos.map((ph) => creditText(ph)).join(" · ")}</span> : null}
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
          <label className="row small canva-stock"><input type="checkbox" checked={stock} onChange={(e) => setStock(e.target.checked)} /> Claude escolhe fotos profissionais no Unsplash</label>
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

type P = ReturnType<typeof useApp>["p"];
/** Cria o post no Canva (com fotos do Unsplash, se pedido) e guarda o link no post. Usado pelo botão e pela ação em lote. */
export async function canvaForContent(p: P, client: Client, c: Content, opts: { kitId?: string | null; useStock: boolean; note?: string; brief?: string; pieces?: number }, step: (s: string) => void): Promise<string> {
  if (!p.mcp || !c.copy) throw new Error("Post sem texto ou Canva indisponível.");
  const pieces = opts.pieces ?? (c.format === "CAROUSEL" ? Math.max(1, Math.min(10, c.copy.slides?.length ?? 1)) : c.format === "STORIES" ? Math.max(1, Math.min(5, c.copy.stories?.length ?? 1)) : 1);
  const brief = opts.brief ?? canvaBrief(c, c.copy, client.name, pieces, opts.note ?? "");
  const kitId = opts.kitId === undefined ? client.canvaBrandKit?.id ?? null : opts.kitId;
  const useStock = opts.useStock, note = opts.note ?? "";
  // Fotos profissionais do Unsplash escolhidas para o post e levadas para o Canva
  let photos: StockPhoto[] = [], refs: string[] = [], photoNote = "";
  if (useStock) {
    try {
      step("Buscando fotos no Unsplash…");
      photos = await pickStockPhotos(p.mcp!, p.sample, c, client.name, Math.min(4, pieces), note.trim());
      for (const ph of photos) {
        step(`Levando fotos para o Canva (${refs.length + 1}/${photos.length})…`);
        const id = await uploadToCanva(p.mcp!, await downloadUrl(p.mcp!, ph.id), `Unsplash – ${ph.author} – ${ph.description}`.slice(0, 120)).catch(() => null);
        if (id) refs.push(id);
      }
      photos = photos.slice(0, refs.length);
    } catch { photos = []; refs = []; photoNote = " (sem fotos do Unsplash: o conector não respondeu)"; }
  }
  const fullBrief = refs.length ? `${brief}\nUse as ${refs.length} fotos anexadas (Unsplash) na composição, com recorte, enquadramento ou sobreposição a serviço do conceito: ${photos.map((ph, i) => `${i + 1}) ${ph.description}`).join("; ")}.` : brief;
  step("Pedindo o design ao Canva…");
  const d = await createInCanva(p.mcp!, { brief: fullBrief, brandKitId: kitId ?? undefined, format: c.format, references: refs }, step);
  const url = d.edit_url || d.url;
  await p.db!.doc(`contents/${c.id}`).update(clean({ canva: { designId: d.id, url, at: now(), by: p.userId, brandKitId: kitId ?? null, photos: photos.map((ph) => ({ id: ph.id, author: ph.author, authorUrl: ph.authorUrl, pageUrl: ph.pageUrl, description: ph.description })) }, updatedAt: now() }));
  if (photos.length) step(photos.map(creditText).join(" · "));
  await audit(p.db, p.userId, "content.canva", "Content", `Design criado no Canva para "${c.title}"`, { entityId: c.id, clientId: c.clientId });
  return `pronto no Canva${photos.length ? ` com ${photos.length} foto(s) do Unsplash` : ""}${photoNote} — abra o post para editar lá.`;
}

/** O Claude cria as buscas a partir do post, olha as descrições das fotos e escolhe as que servem à mensagem. */
async function pickStockPhotos(mcp: NonNullable<ReturnType<typeof useApp>["p"]["mcp"]>, sample: SampleFn | null, c: Content, clientName: string, n: number, note: string): Promise<StockPhoto[]> {
  const b = c.body ?? {};
  const ctx = JSON.stringify({ cliente: clientName, titulo: c.title, tema: c.theme, gancho: b.hook, mensagem: b.centralMessage, abordagem: b.approach, visual: (c.copy?.slides ?? []).map((s) => s.visual).filter(Boolean), conceito: c.designConcept, orientacao: note || undefined });
  let queries = [c.theme || c.title];
  if (sample) {
    const r = (await sample.json(`Você é diretor de arte. Para o post abaixo, escreva 2 ou 3 buscas CURTAS (2–4 palavras, em português) para achar fotos profissionais no Unsplash que tragam significado à mensagem — nada genérico nem clichê. Cada busca é um conceito visual separado.\n\n${ctx}\n\nResponda só com JSON: {"queries": string[]}`, { modelTier: "quick" }).catch(() => null)) as { queries?: string[] } | null;
    if (r?.queries?.length) queries = r.queries.slice(0, 3).map(String);
  }
  const found = new Map<string, StockPhoto>();
  for (const q of queries) for (const ph of (await searchPhotos(mcp, q, { orientation: c.format === "STORIES" || c.format === "REELS" ? "portrait" : "portrait", perPage: 10 })).photos) found.set(ph.id, ph);
  const list = [...found.values()];
  if (!list.length) return [];
  if (!sample) return list.slice(0, n);
  const pick = (await sample.json(`Você é diretor de arte. Escolha até ${n} fotos desta lista que melhor servem à mensagem do post (significado, não enfeite), combinam entre si e evitam clichês. Use só ids da lista.\n\n## Post\n${ctx}\n\n## Fotos (id · descrição · cor predominante)\n${list.map((ph) => `${ph.id} · ${ph.description || "(sem descrição)"} · ${ph.color}`).join("\n")}\n\nResponda só com JSON: {"ids": string[]}`, { modelTier: "default" }).catch(() => null)) as { ids?: string[] } | null;
  const chosen = (pick?.ids ?? []).map((id) => found.get(String(id))).filter(Boolean) as StockPhoto[];
  return (chosen.length ? chosen : list).slice(0, n);
}
