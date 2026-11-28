import { useApp } from "../app";
import { audit, clean, newId, now } from "../lib/data";

const toList = (v: string) => v.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
import { downloadImage, driveErrorMessage, findFolders, findImagesFor, folderInfo, isFolder, isImage, keywordsFrom, listFolder, parseFolderId, searchImages, type DriveItem } from "../lib/drive";
import { formatSize, imageSize, optimizeImage, uploadAsset, assetErrorMessage } from "../lib/files";
import type { Client, ClientFile } from "../lib/model";
import { dbErrorMessage } from "../lib/platform";
import { Button, Card, ConfirmButton, cx, Field, Modal, Notice, toast } from "../ui/kit";

const { useState, useEffect } = React;

/** Importa uma imagem do Drive para o banco (otimizada), guardando o link do original. */
export async function importDriveImage(p: ReturnType<typeof useApp>["p"], client: Client, f: DriveItem, opts: { folder?: string; tags?: string[] } = {}): Promise<{ file: ClientFile; saved: number }> {
  const original = await downloadImage(p.mcp!, f);
  const opt = await optimizeImage(original, 2160);
  const up = await uploadAsset(p.assets!, opt.file);
  const dims = await imageSize(opt.file);
  const id = newId();
  const doc = clean({
    kind: "IMAGE", title: f.title.replace(/\.[^.]+$/, ""), assetId: up.id, url: up.url, mimeType: opt.file.type, size: opt.file.size,
    width: dims?.width, height: dims?.height, tags: (opts.tags ?? []).map((t) => t.toLowerCase()), aiTags: [], aiStatus: "PENDING", favorite: false,
    folder: opts.folder || undefined, driveFileId: f.id, driveUrl: f.viewUrl, createdAt: now(), createdBy: p.userId,
  }) as Omit<ClientFile, "id">;
  await p.db!.doc(`clients/${client.id}/files/${id}`).set(doc as unknown as Record<string, unknown>);
  window.dispatchEvent(new Event("mibia-storage"));
  return { file: { id, ...doc } as ClientFile, saved: opt.before - opt.after };
}

/** Pasta do Google Drive vinculada ao cliente (no cabeçalho do cadastro). */
export function DriveLink({ client }: { client: Client }) {
  const { p } = useApp();
  const [open, setOpen] = useState(false);
  if (!p.mcp && !client.driveFolder) return null;
  return (
    <>
      {client.driveFolder ? (
        <span className="drive-link small">
          <span aria-hidden>📁</span> Drive: <a href={client.driveFolder.url} target="_blank" rel="noreferrer">{client.driveFolder.name}</a>
          {p.canWrite && p.mcp && <button className="link" onClick={() => setOpen(true)}>trocar</button>}
        </span>
      ) : p.canWrite && <Button small onClick={() => setOpen(true)}>Vincular pasta do Google Drive</Button>}
      {open && <LinkModal client={client} onClose={() => setOpen(false)} />}
    </>
  );
}

function LinkModal({ client, onClose }: { client: Client; onClose: () => void }) {
  const { p } = useApp();
  const [link, setLink] = useState("");
  const [name, setName] = useState(client.name);
  const [found, setFound] = useState<DriveItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function save(folder: { id: string; name: string; url: string } | null) {
    try {
      await p.db!.doc(`clients/${client.id}`).update({ driveFolder: folder, updatedAt: now() });
      await audit(p.db, p.userId, "client.drive", "Client", folder ? `Pasta do Drive "${folder.name}" vinculada a "${client.name}"` : `Pasta do Drive desvinculada de "${client.name}"`, { clientId: client.id });
      toast.ok(folder ? `Pasta "${folder.name}" vinculada.` : "Pasta desvinculada."); onClose();
    } catch (e) { setError(dbErrorMessage(e)); }
  }
  async function byLink() {
    const id = parseFolderId(link);
    if (!id) return setError("Cole o link da pasta (drive.google.com/drive/folders/…).");
    setBusy("link"); setError("");
    try { await save(await folderInfo(p.mcp!, id)); } catch (e) { setError(driveErrorMessage(e)); } finally { setBusy(null); }
  }
  async function byName() {
    if (!name.trim()) return;
    setBusy("find"); setError("");
    try { setFound((await findFolders(p.mcp!, name)).files); } catch (e) { setError(driveErrorMessage(e)); } finally { setBusy(null); }
  }
  return (
    <Modal title={`Pasta do Google Drive · ${client.name}`} onClose={onClose}>
      <div className="stack">
        <p className="small muted">A pasta do cliente no Drive guarda o acervo completo. No Banco de imagens você navega por ela, busca e importa só o que vai para os posts (já otimizado).</p>
        {error && <Notice tone="bad">{error}</Notice>}
        <Field label="Link da pasta" id="dl-link" hint="No Drive: botão direito na pasta › Compartilhar › Copiar link">
          <div className="row"><input id="dl-link" className="input grow" placeholder="https://drive.google.com/drive/folders/…" value={link} onChange={(e) => setLink(e.target.value)} /><Button variant="primary" busy={busy === "link"} onClick={byLink}>Vincular</Button></div>
        </Field>
        <Field label="Ou procure pelo nome" id="dl-name">
          <div className="row"><input id="dl-name" className="input grow" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void byName()} /><Button busy={busy === "find"} onClick={byName}>Procurar</Button></div>
        </Field>
        {found && (found.length === 0 ? <p className="small muted">Nenhuma pasta com esse nome.</p> : (
          <ul className="plain-list">{found.map((f) => (
            <li key={f.id} className="row between"><span>📁 {f.title} <span className="tiny muted">{f.modifiedTime ? `· alterada em ${new Date(f.modifiedTime).toLocaleDateString("pt-BR")}` : ""}</span></span>
              <Button small onClick={() => save({ id: f.id, name: f.title, url: f.viewUrl || `https://drive.google.com/drive/folders/${f.id}` })}>Usar esta</Button></li>
          ))}</ul>
        ))}
        {client.driveFolder && <ConfirmButton small variant="ghost" label="Desvincular pasta" question="Desvincular? As imagens já importadas continuam no banco." confirmLabel="Desvincular" onConfirm={() => save(null)} />}
      </div>
    </Modal>
  );
}

/** Navegador da pasta do cliente no Drive, dentro do Banco de imagens: pastas, busca, prévias e importação. */
export function DriveBrowser({ client, files, folders, currentFolder }: { client: Client; files: ClientFile[]; folders: string[]; currentFolder: string | null }) {
  const { p } = useApp();
  const root = client.driveFolder!;
  const [path, setPath] = useState<{ id: string; name: string }[]>([{ id: root.id, name: root.name }]);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [dest, setDest] = useState(currentFolder ?? "");
  const [tags, setTags] = useState("");
  const here = path[path.length - 1];
  const imported = new Map(files.filter((f) => f.driveFileId).map((f) => [f.driveFileId!, f]));

  useEffect(() => { setPath([{ id: root.id, name: root.name }]); }, [root.id]);
  useEffect(() => { setDest(currentFolder ?? ""); }, [currentFolder]);
  useEffect(() => { void load(); }, [here.id, searching]);

  async function load(more = false) {
    if (!p.mcp) return;
    setLoading(true); setError("");
    try {
      const r = searching ? await searchImages(p.mcp, root.id, searching, more ? next : undefined) : await listFolder(p.mcp, here.id, more ? next : undefined);
      const sorted = r.files.sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.title.localeCompare(b.title, "pt-BR", { numeric: true }));
      setItems(more ? [...items, ...sorted] : sorted); setNext(r.next);
      if (!more) setSel(new Set());
    } catch (e) { setError(driveErrorMessage(e)); } finally { setLoading(false); }
  }
  const images = items.filter(isImage);
  async function loadPreviews() {
    if (!p.mcp) return;
    setBusy("prev");
    const todo = images.filter((f) => !previews[f.id] && Number(f.fileSize ?? 0) < 8 * 1024 * 1024).slice(0, 24);
    for (const [i, f] of todo.entries()) {
      setBusy(`prev ${i + 1}/${todo.length}`);
      try { const file = await downloadImage(p.mcp, f); const small = await optimizeImage(file, 360); setPreviews((x) => ({ ...x, [f.id]: URL.createObjectURL(small.file) })); }
      catch (e) { if (["not_in_manifest", "not_granted", "server_not_connected", "needs_reauth"].includes((e as { code?: string })?.code ?? "")) { setError(driveErrorMessage(e)); break; } }
    }
    setBusy(null);
  }
  async function importSelected() {
    if (!p.mcp || !p.assets) return;
    const list = images.filter((f) => sel.has(f.id) && !imported.has(f.id));
    if (!list.length) return toast.err("Selecione imagens que ainda não foram importadas.");
    let ok = 0, saved = 0;
    for (const [i, f] of list.entries()) {
      setBusy(`imp ${i + 1}/${list.length}`);
      try {
        const r = await importDriveImage(p, client, f, { folder: dest, tags: toList(tags) });
        saved += r.saved;
        ok++;
      } catch (e) {
        const msg = assetErrorMessage(e, `"${f.title}"`) ?? driveErrorMessage(e);
        toast.err(`${f.title}: ${msg}`);
        if (["quota_or_state", "not_in_manifest", "not_granted", "needs_reauth", "server_not_connected"].includes((e as { code?: string })?.code ?? "")) break;
      }
    }
    await audit(p.db, p.userId, "file.drive.import", "File", `${ok} imagem(ns) importadas do Google Drive para "${client.name}"`, { clientId: client.id });
    toast.ok(`${ok} imagem(ns) importadas${dest ? ` para a pasta "${dest}"` : ""}.${saved > 0 ? ` Otimização economizou ${formatSize(saved)}.` : ""} Use “Analisar com Claude” para gerar descrição e tags.`);
    window.dispatchEvent(new Event("mibia-storage"));
    setSel(new Set()); setBusy(null);
  }
  const selectable = images.filter((f) => !imported.has(f.id));
  const allSel = selectable.length > 0 && selectable.every((f) => sel.has(f.id));

  return (
    <Card title="Google Drive" sub={<>Pasta do cliente: <a href={root.url} target="_blank" rel="noreferrer">{root.name}</a>. Navegue, busque e importe só o que vai para os posts.</>}>
      <div className="stack-sm">
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="row wrap">
          <nav className="crumbs small" aria-label="Caminho no Drive">
            {searching ? <><button className="link" onClick={() => { setSearching(""); setQuery(""); }}>{root.name}</button> › busca “{searching}”</> :
              path.map((f, i) => <span key={f.id}>{i > 0 && " › "}{i < path.length - 1 ? <button className="link" onClick={() => setPath(path.slice(0, i + 1))}>{f.name}</button> : <strong>{f.name}</strong>}</span>)}
          </nav>
          <span className="grow" />
          <input className="input input-narrow" aria-label="Buscar no Drive do cliente" placeholder="Buscar imagens no Drive" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setSearching(query.trim())} />
          <Button small onClick={() => setSearching(query.trim())}>Buscar</Button>
          <Button small variant="ghost" onClick={() => load()} busy={loading}>Atualizar</Button>
        </div>
        {items.length === 0 && !loading && !error && <p className="small muted">{searching ? "Nenhuma imagem encontrada." : "Pasta vazia (ou só com arquivos que não são imagens)."}</p>}
        {items.filter(isFolder).length > 0 && (
          <div className="row wrap">{items.filter(isFolder).map((f) => <button key={f.id} className="folder" onClick={() => setPath([...path, { id: f.id, name: f.title }])}>📁 {f.title}</button>)}</div>
        )}
        {images.length > 0 && (
          <>
            <div className="row wrap small">
              {p.canWrite && <label className="check"><input type="checkbox" aria-label="Selecionar todas do Drive" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(selectable.map((f) => f.id)))} /> Selecionar todas ({selectable.length})</label>}
              <span className="muted">{images.length} imagem(ns){imported.size ? ` · ${images.filter((f) => imported.has(f.id)).length} já no banco` : ""}</span>
              <span className="grow" />
              <Button small variant="ghost" busy={Boolean(busy?.startsWith("prev"))} disabled={Boolean(busy)} onClick={loadPreviews}>{busy?.startsWith("prev ") ? `Carregando prévias ${busy.slice(5)}…` : "Mostrar prévias"}</Button>
            </div>
            <div className="drive-grid">
              {images.map((f) => {
                const done = imported.get(f.id);
                return (
                  <label key={f.id} className={cx("drive-item", sel.has(f.id) && "drive-item-sel", done && "drive-item-done")}>
                    <div className="drive-thumb">{previews[f.id] ? <img src={previews[f.id]} alt={f.title} /> : <span aria-hidden>🖼</span>}</div>
                    <span className="row" style={{ gap: 6 }}>
                      {p.canWrite && !done && <input type="checkbox" aria-label={`Selecionar ${f.title} do Drive`} checked={sel.has(f.id)} onChange={() => { const n = new Set(sel); n.has(f.id) ? n.delete(f.id) : n.add(f.id); setSel(n); }} />}
                      <span className="truncate small" title={f.title}>{f.title}</span>
                    </span>
                    <span className="tiny muted">{f.fileSize ? formatSize(Number(f.fileSize)) : ""}{done ? " · ✓ no banco" : ""}{f.viewUrl && <> · <a href={f.viewUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>abrir</a></>}</span>
                  </label>
                );
              })}
            </div>
          </>
        )}
        {next && <Button small variant="ghost" busy={loading} onClick={() => load(true)}>Carregar mais</Button>}
        {p.canWrite && sel.size > 0 && (
          <div className="bulkbar" role="toolbar" aria-label="Importar do Drive">
            <strong>{sel.size} do Drive</strong>
            <select className="input input-narrow" aria-label="Pasta de destino no banco" value={dest} onChange={(e) => setDest(e.target.value)}>
              <option value="">Banco: sem pasta</option>
              {folders.map((f) => <option key={f} value={f}>Banco: 📁 {f}</option>)}
            </select>
            <input className="input input-narrow" aria-label="Tags para as importadas" placeholder="tags (opcional)" value={tags} onChange={(e) => setTags(e.target.value)} />
            <Button small variant="primary" busy={Boolean(busy?.startsWith("imp"))} disabled={Boolean(busy)} onClick={importSelected}>{busy?.startsWith("imp ") ? `Importando ${busy.slice(4)}…` : "Importar para o banco"}</Button>
            <Button small variant="ghost" onClick={() => setSel(new Set())}>Limpar seleção</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * Antes de criar o design: se o pedido cita algo ("fotos da equipe"), procura no Drive do cliente,
 * importa as que ainda não estão no banco e devolve o contexto com elas + uma nota para o Claude usá-las.
 */
export async function bringDriveImages(p: ReturnType<typeof useApp>["p"], k: import("../lib/ai").ClientKnowledge, text: string, onStep?: (s: string) => void, max = 4) {
  const root = k.client.driveFolder;
  if (!root || !p.mcp || !p.assets || !p.canWrite) return { knowledge: k, note: "", imported: 0 };
  const kws = keywordsFrom(text);
  if (!kws.length) return { knowledge: k, note: "", imported: 0 };
  onStep?.(`Procurando “${kws.join(", ")}” no Google Drive do cliente…`);
  const found = (await Promise.all(kws.map((w) => findImagesFor(p.mcp!, root.id, w, 12).catch(() => [] as DriveItem[])))).flat();
  const byDrive = new Map(k.files.filter((f) => f.driveFileId).map((f) => [f.driveFileId!, f]));
  const already = found.filter((f) => byDrive.has(f.id)).map((f) => byDrive.get(f.id)!);
  const toImport = found.filter((f) => !byDrive.has(f.id) && Number(f.fileSize ?? 0) < 25 * 1024 * 1024).slice(0, Math.max(0, max - already.length));
  const added: ClientFile[] = [];
  for (const [i, f] of toImport.entries()) {
    onStep?.(`Importando do Drive ${i + 1} de ${toImport.length}: ${f.title}…`);
    try { added.push((await importDriveImage(p, k.client, f, { tags: kws })).file); } catch { /* segue com as outras */ }
  }
  // Também valem imagens do banco cujo nome/tags/pasta citam a palavra
  const bank = k.files.filter((f) => f.kind === "IMAGE" && kws.some((w) => [f.title, f.folder ?? "", ...(f.tags ?? []), ...(f.aiTags ?? []), f.aiDescription ?? ""].join(" ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(w)));
  const chosen = Array.from(new Map([...added, ...already, ...bank].map((f) => [f.id, f])).values());
  if (!chosen.length) return { knowledge: k, note: `(Nenhuma imagem encontrada no Drive ou no banco para "${kws.join(", ")}".)`, imported: 0 };
  return {
    knowledge: { ...k, files: [...added, ...k.files] },
    note: `IMAGENS PEDIDAS ("${kws.join(", ")}"): use com protagonismo estas imagens do banco — ${chosen.map((f) => `${f.id} (${f.title})`).join(", ")}.`,
    imported: added.length,
  };
}
