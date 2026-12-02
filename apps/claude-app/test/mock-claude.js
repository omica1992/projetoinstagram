// Simulador local das capacidades do claude.ai (db, user, sample, assets) — SÓ PARA TESTES.
(function () {
  const store = new Map(); // path -> object
  if (window.__seed) for (const [k, v] of Object.entries(window.__seed)) store.set(k, v);
  window.__mockDump = () => Object.fromEntries(store);
  const listeners = new Set();
  const notify = () => setTimeout(() => listeners.forEach((l) => l()), 0);
  const parent = (path) => path.split("/").slice(0, -1).join("/");
  const snapOf = (path) => { const d = store.get(path); return { id: path.split("/").pop(), exists: !!d, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined), metadata: { fromCache: false, hasPendingWrites: false } }; };
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], v) : v; return o; };
  const ops = { "==": (a, b) => a === b, "!=": (a, b) => a !== b, "<": (a, b) => a < b, ">": (a, b) => a > b, "in": (a, b) => b.includes(a), "array-contains": (a, b) => Array.isArray(a) && a.includes(b) };
  function query(col, filters = [], order = null, lim = null) {
    const run = () => {
      let docs = [...store.keys()].filter((p) => parent(p) === col).map(snapOf);
      for (const [f, op, v] of filters) docs = docs.filter((d) => ops[op](d.data()[f], v));
      if (order) docs.sort((a, b) => { const x = a.data()[order[0]], y = b.data()[order[0]]; const c = x === y ? 0 : x === undefined ? 1 : y === undefined ? -1 : x < y ? -1 : 1; return order[1] === "desc" ? -c : c; });
      if (lim) docs = docs.slice(0, lim);
      return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } };
    };
    return {
      where: (f, op, v) => query(col, [...filters, [f, op, v]], order, lim),
      orderBy: (f, dir = "asc") => query(col, filters, [f, dir], lim),
      limit: (n) => query(col, filters, order, n),
      get: async () => run(),
      onSnapshot(next) { const l = () => next(run()); listeners.add(l); setTimeout(l, 5); return () => listeners.delete(l); },
      doc: (id) => docRef(`${col}/${id || Math.random().toString(36).slice(2, 12)}`),
      add: async (data) => { const r = docRef(`${col}/${Math.random().toString(36).slice(2, 12)}`); await r.set(data); return r; },
      path: col,
    };
  }
  function docRef(path) {
    return {
      id: path.split("/").pop(), path,
      get: async () => snapOf(path),
      set: async (d) => { store.set(path, JSON.parse(JSON.stringify(d))); notify(); },
      update: async (d) => { if (!store.has(path)) throw { code: "invalid_argument", message: "não existe" }; store.set(path, merge(store.get(path), JSON.parse(JSON.stringify(d)))); notify(); },
      delete: async () => { store.delete(path); notify(); },
      onSnapshot(next) { const l = () => next(snapOf(path)); listeners.add(l); setTimeout(l, 5); return () => listeners.delete(l); },
      collection: (sub) => query(`${path}/${sub}`),
    };
  }
  const db = { doc: docRef, collection: (p) => query(p) };

  // Claude simulado: responde conforme o tipo de pedido
  window.__samples = [];
  function fakeAnswer(input) {
    const text = typeof input === "string" ? input : input.map((t) => t.content).join("\n");
    window.__samples.push(text);
    const m = text.match(/exatamente (\d+) pautas/);
    if (text.includes("agente de ESTRATÉGIA")) return { objectives: [{ goal: "Aumentar encomendas", metric: "pedidos no direct" }], positioningFocus: "Pão de verdade, perto de você", keyMessages: ["fermentação natural"], pillars: [{ name: "Bastidores", description: "Como é feito" }, { name: "Café da manhã", description: "Combos" }] };
    if (text.includes("agente de DATAS")) { const y = text.match(/de (20\d\d)/)[1]; return { events: [{ date: `${y}-12-25`, title: "Natal", relevance: "Encomendas" }] }; }
    if (m) {
      const n = Number(m[1]); const per = text.match(/Período: \S+ de (\d{4})/); const y = per ? per[1] : "2026";
      return { items: Array.from({ length: n + 1 }, (_, i) => ({ title: `Pauta ${i + 1}`, theme: "Tema " + (i + 1), date: `${y}-12-${String(2 + Math.floor(i / 2) * 2).padStart(2, "0")}`, format: window.__dupMode ? (i % 2 ? "CAROUSEL" : "FEED") : i % 3 === 0 ? "CAROUSEL" : i % 3 === 1 ? "REELS" : "STORIES", objective: "ALCANCE", funnelStage: i % 2 ? "MIDDLE" : "TOP", contentType: "EDUCATIVO", audience: "Moradores", hook: "Você sabia?", approach: "Leve", centralMessage: "Pão de verdade", cta: "Encomende", rationale: "Equilíbrio", outline: ["capa", "dica"], caption: "Legenda complementar da pauta " + (i + 1) })) };
    }
    if (text.includes("agente de REVISÃO")) return { score: 8, approved: true, summary: "Equilibrado", issues: [{ item: 1, severity: "suggestion", problem: "Gancho genérico", fix: "Ser mais específico" }] };
    if (text.includes("Reescreva APENAS")) { const out = {}; for (const f of ["title", "hook", "cta", "theme", "approach", "centralMessage", "rationale", "audience"]) if (text.includes(`"${f}": string`)) out[f] = `${f} novo do Claude`; return out; }
    if (text.includes("assistente do planejamento")) {
      const ids = [...text.matchAll(/"id":"([^"]+)"/g)].map((x) => x[1]);
      return { reply: "Feito.", operations: ids.length ? [{ action: "UPDATE", id: ids[0], changes: { format: "CAROUSEL", hook: "Gancho do chat" } }] : [] };
    }
    if (text.includes("Produza o conteúdo final")) return { headline: "Chamada do Claude", artText: "Texto", caption: "Legenda gerada", cta: "Encomende", hashtags: ["#pao"], slides: [{ title: "Capa", text: "Slide 1", visual: "foto" }, { title: "Dica", text: "Slide 2" }], script: { hook: "Olha isso", duration: 15, narration: "Oi, hoje eu te mostro como nasce o nosso pão.", scenes: [{ seconds: 3, narration: "Oi", visual: "close" }, { seconds: 12, narration: "Veja a massa", visual: "mãos sovando", onScreenText: "Fermentação natural" }], audio: "acústico", recordingTips: ["Luz natural"] }, stories: [{ text: "Tela 1", interaction: "enquete" }] };
    // Motor HTML/CSS
    if (text.includes("## Como escrever cada peça (HTML/CSS)")) {
      const spec = (text.split("## Texto obrigatório por peça")[1] || "").split("\n## ")[0];
      const lines = spec.split("\n").filter((l) => /^Peça \d+:/.test(l));
      const textsOf = (n) => { const l = lines.find((x) => x.startsWith(`Peça ${n}:`)) || ""; return [...l.split(" — opcional")[0].matchAll(/“([^”]+)”/g)].map((m) => m[1]); };
      const img = (text.match(/^- ([a-z0-9]+) · IMAGE/m) || [])[1];
      const logo = (text.match(/^- ([a-z0-9]+) · LOGO/m) || [])[1];
      const piece = (n) => `<div style="position:absolute;inset:0;background:radial-gradient(circle at 70% 30%,#3a7bd5,#0a1a4a 70%)"></div>` + (img ? `<img data-file="${img}" alt="foto" style="position:absolute;left:300px;top:500px;width:700px;height:760px;object-fit:cover;border-radius:40px;filter:drop-shadow(0 20px 30px rgba(0,0,0,.4))">` : "") +
        textsOf(n).map((t, i) => `<h2 style="position:absolute;left:80px;top:${120 + i * 160}px;width:920px;margin:0;font-family:Lora;font-size:${i ? 44 : 88}px;font-weight:${i ? 400 : 700};color:#ffffff">${t}</h2>`).join("") +
        (logo ? `<img data-file="${logo}" alt="logo" style="position:absolute;left:80px;top:1180px;width:200px;height:100px;object-fit:contain">` : "") + `<script>alert(1)</script>`;
      if (text.includes("Você é o DIRETOR DE ARTE fazendo a revisão")) { window.__reviewPrompt = text; window.__reviewImages = window.__pendingImages; window.__reviews = (window.__reviews || 0) + 1; return { score: 6, summary: "Reforcei o contraste e a profundidade", pieces: [] }; }
      if (text.includes("Aplique o pedido abaixo SOMENTE nas peças")) {
        window.__adjustPrompt = text; window.__adjustImages = window.__pendingImages;
        const idx = (text.match(/SOMENTE nas peças ([\d, ]+) do post/) || [])[1].split(",").map((x) => Number(x.trim()));
        return { pieces: idx.map((n) => ({ index: n, html: piece(n) + `<div data-ajuste="1" style="position:absolute;left:80px;top:80px;width:200px;height:20px;background:#fad700"></div>` })) };
      }
      window.__designPrompt = text; window.__designImages = window.__pendingImages;
      const range = text.match(/as peças (\d+) a (\d+)/);
      const from = range ? Number(range[1]) : 1, to = range ? Number(range[2]) : 1;
      return { pieces: Array.from({ length: to - from + 1 }, (_, i) => ({ name: `Slide ${from + i}`, html: piece(from + i) })) };
    }
    if (text.includes("Corrija SOMENTE os problemas listados")) { window.__fixPrompt = text; return {}; }
    if (text.includes("Defina o CONCEITO de direção de arte")) { window.__conceptPrompt = text; return { style: "composição em camadas", idea: "Foto da equipe recortada saindo do grid", focal: "título", composition: "assimétrica", imagery: "img1 recortada", elements: ["ícones em órbita"], depth: "3 planos", typography: "palavra em destaque", slides: ["capa", "miolo"], avoid: ["template"] }; }
    if (text.includes("em CAMADAS editáveis") || text.includes("DIRETOR DE ARTE fazendo a revisão final")) {
      const review = text.includes("DIRETOR DE ARTE fazendo a revisão final");
      if (review) { window.__reviewPrompt = text; window.__reviewImages = window.__pendingImages; } else { window.__designPrompt = text; window.__designImages = window.__pendingImages; }
      const n = review ? (text.match(/"name":"Slide \d+"/g) || []).length || 1 : Number(text.match(/exatamente (\d+) peça/)[1]);
      const img = (text.match(/\n- ([a-z0-9]+) · IMAGE/) || [])[1];
      const logo = (text.match(/\n- ([a-z0-9]+) · LOGO/) || [])[1];
      const designs = Array.from({ length: n }, (_, i) => ({ name: `Slide ${i + 1}`, background: "#111111", layers: [
        { type: "rect", name: "Faixa", x: 0, y: 1000, w: 1080, h: 350, fill: "#c8902e", gradient: { from: "#C8902E", to: "#111111", angle: 180, fromOpacity: 1, toOpacity: 1 } },
        ...(img ? [{ type: "image", name: "Foto", fileId: img, x: 80, y: 80, w: 920, h: 600, fit: "cover", radius: 24, shadow: { color: "#000000", blur: 40, x: 0, y: 20, opacity: 0.4 } }] : []),
        { type: "image", name: "Inventada", fileId: "nao-existe", x: 0, y: 0, w: 10, h: 10 },
        ...(logo ? [{ type: "image", name: "Logo", fileId: logo, x: 80, y: 700, w: 200, h: 100, fit: "contain" }] : []),
        { type: "text", name: "Título", text: "Chamada do Claude " + (i + 1), x: 80, y: 820, w: 920, h: 160, fontFamily: "Fraunces", fontSize: 96, fontWeight: 700, color: review ? "#222222" : "corruim", align: "left" },
      ] }));
      return review ? { score: 6, summary: "Reforcei o contraste do título e do logo", designs } : { designs };
    }
    if (text.includes("A equipe escolheu a foto anexada")) { window.__adaptPrompt = text; window.__adaptImages = window.__pendingImages; const id = text.match(/foto anexada \(id ([a-z0-9]+)/)[1]; return { design: { name: "Slide", background: "#111111", layers: [ { type: "image", name: "Foto escolhida", fileId: id, x: 0, y: 0, w: 1080, h: 1350, fit: "cover" }, { type: "rect", name: "Degradê", x: 0, y: 700, w: 1080, h: 650, fill: "#000000", gradient: { from: "#000000", to: "#000000", angle: 180, fromOpacity: 0, toOpacity: 0.8 } }, { type: "icon", name: "Ícone", icon: "calendar", x: 80, y: 900, w: 120, h: 120, color: "#FFFFFF" }, { type: "text", name: "Título", text: "Ajustado à foto", x: 80, y: 1050, w: 920, h: 150, fontFamily: "Lora", fontSize: 90, fontWeight: 700, color: "#FFFFFF" } ] } }; }
    if (text.includes("Crie UMA pauta para a data")) { const d = text.match(/publicada em (\d{4}-\d{2}-\d{2})/)[1]; return { item: { title: "Pauta da data", theme: "Data", date: d, format: "FEED", objective: "ENGAJAMENTO", funnelStage: "TOP", contentType: "RELACIONAMENTO", audience: "x", hook: "Gancho da data", approach: "x", centralMessage: "x", cta: "Comente", rationale: "Data relevante", outline: [], caption: "Legenda" } }; }
    if (text.includes("BASE DE CONHECIMENTO do cliente")) { window.__kbPrompt = text; window.__kbImages = window.__pendingImages; return { segment: "Software de gestão para salões", summary: "A Beleg oferece sistema e consultoria para salões.", fields: { businessDescription: "Sistema de gestão para salões de beleza com consultoria", targetAudience: "Donas de salão", toneOfVoice: "Acolhedor e prático", forbiddenWords: ["barato", "milagre"] }, sources: { businessDescription: "texto do site", toneOfVoice: "inferido das legendas" }, missing: ["currentOffers"] }; }
    if (text.includes("fotos anexadas (numeradas")) { window.__pickImages = window.__pendingImages; const n = Number(text.match(/entre as (\d+) fotos/)[1]); return { photos: Array.from({ length: n }, (_, i) => ({ n: i + 1, description: "Foto " + (i + 1) + " da equipe no evento", tags: ["equipe", "evento"], fits: i < 2, why: "combina" })) }; }
    if (text.includes("Audite o TEXTO deste conteúdo")) { window.__copyAudits = (window.__copyAudits || 0) + 1; window.__copyAuditPrompt = text; if (text.includes("corrigida pela revisão")) return { score: 9.2, approved: true, issues: [] }; }
    if (text.includes("Você mantém a memória de qualidade")) { window.__lessonPrompt = text; return { client: ["Nunca cite submarcas que não estão cadastradas"], agency: ["Toda fonte precisa de uma reserva sem serifa"] }; }
    if (text.includes("Você é o AUDITOR DE QUALIDADE")) { window.__finalAudits = (window.__finalAudits || 0) + 1; window.__finalAuditImages = window.__pendingImages; return window.__finalAudits === 1 ? { score: 7, issues: [{ piece: 1, problem: "Título sem contraste suficiente sobre a foto" }] } : { score: 9, issues: [] }; }
    if (text.includes("Audite o TEXTO deste conteúdo")) return { score: 7, approved: false, issues: [{ severity: "blocking", field: "legenda", problem: "Palavra proibida", fix: "Remover" }, { severity: "suggestion", field: "cta", problem: "CTA fraco", fix: "Deixar mais direto" }] };
    if (text.includes("Aplique SOMENTE as correções abaixo")) { window.__fixCopyPrompt = text; const cur = JSON.parse(text.split("## Copy atual (JSON)\n")[1].split("\n\nResponda")[0]); return { ...cur, caption: "Legenda corrigida pela revisão" }; }
    if (text.includes("manual da marca")) { window.__lastImages = window.__pendingImages || 0; return { colors: [{ name: "Dourado", hex: "#c8902e", role: "primary" }, { name: "Café", hex: "#4A2C1A", role: "secondary" }, { name: "Inválida", hex: "dourado", role: "accent" }], primaryFont: "Fraunces", secondaryFont: "Inter", typographyNotes: "Títulos em Fraunces 600", graphicStyle: "Minimalista", textures: "Textura de papel kraft e trigo estilizado", logoUsage: "Área de proteção igual à altura do P", photographicStyle: "", visualGuidelines: "Evitar fundos poluídos", summary: "Manual da Padaria com paleta dourada.", missing: ["estilo fotográfico"] }; }
    if (text.includes("Analise esta imagem")) return { description: "Vitrine com pães", people: [], products: ["pão"], environments: ["padaria"], tags: ["vitrine", "pão"] };
    if (text.includes("material institucional")) return { summary: "Resumo do documento", keyFacts: ["Fato 1", "Fato 2"] };
    return null;
  }
  const sample = async (input, opts = {}) => { window.__pendingImages = (opts.images || []).length; await new Promise((r) => setTimeout(r, 150)); const a = fakeAnswer(input); const text = a ? JSON.stringify(a) : "Resposta de teste da Skill."; opts.onText?.({ text, delta: text }); return { text, truncated: false, modelTierApplied: "default" }; };
  sample.json = async (input, opts) => { const { text } = await sample(input, opts); return JSON.parse(text); };
  sample.limits = async () => ({ maxInputBytes: 262144, images: { maxCount: 5, maxBytes: 5e6, mediaTypes: ["image/png", "image/jpeg"] } });

  const blobs = new Map();
  // Regras do armazenamento do claude.ai: tipo obrigatório, só formatos aceitos
  const ACCEPTED = /^(image\/(png|jpeg|gif|webp|svg\+xml)|video\/(mp4|quicktime|webm)|application\/pdf|font\/(ttf|otf|woff|woff2)|text\/(plain|markdown|csv|css|javascript)|application\/json)$/;
  const assets = { upload: async (blob, opts = {}) => {
    const type = opts.type || blob.type;
    if (!type) throw { code: "invalid_request", message: "tipo vazio" };
    if (!ACCEPTED.test(type)) throw { code: "unsupported_type", message: "tipo não aceito: " + type }; const id = Math.random().toString(36).slice(2); const url = URL.createObjectURL(blob); blobs.set(id, { url, size: blob.size }); window.__uploads = (window.__uploads || []).concat([{ id, size: blob.size, type }]); return { id, url, sizeBytes: blob.size, contentType: blob.type }; },
    list: async () => { const v = [...blobs.values()]; return { assets: [], usage: { files: v.length, bytes: v.reduce((a, b) => a + b.size, 0), maxFiles: 1000, maxBytes: 50 * 1024 * 1024 } }; },
    delete: async (id) => { blobs.delete(id); window.__deleted = (window.__deleted || []).concat([id]); return {}; } };
  const user = { id: async () => window.__as || "u-teste", isOwner: async () => !window.__as, canEdit: async () => !window.__as, can: async () => window.__asLevel !== "reader", me: async () => ({ id: "u-teste", name: "Teste" }), profiles: async (ids) => Object.fromEntries(ids.map((i) => [i, { id: i, name: "Pessoa " + i }])), name: async () => "Teste", search: async (q) => (q ? [{ id: "u-novo", name: "Nova Pessoa", avatarUrl: "" }] : []) };
  window.__store = store;
  const downloads = { save: async (req) => { window.__downloads = (window.__downloads || []).concat([{ filename: req.filename, size: req.data.size ?? req.data.byteLength ?? req.data.length, type: req.data.type }]); return { ok: true }; } };
  // Google Drive falso: pasta do cliente com subpasta e imagens
  const png = () => { const c = document.createElement("canvas"); c.width = 1600; c.height = 1200; const x = c.getContext("2d"); x.fillStyle = "#" + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0"); x.fillRect(0, 0, 1600, 1200); return c.toDataURL("image/png").split(",")[1]; };
  const F = (id, title, parentId, mimeType, extra = {}) => ({ id, title, parentId, mimeType, viewUrl: "https://drive.google.com/x/" + id, modifiedTime: "2026-11-01T10:00:00Z", ...extra });
  const driveFiles = [
    F("rootBeleg1234", "Beleg - Cliente", "raiz", "application/vnd.google-apps.folder"),
    F("subFotos12345", "Fotos 2026", "rootBeleg1234", "application/vnd.google-apps.folder"),
    F("img0000000001", "fachada.jpg", "rootBeleg1234", "image/jpeg", { fileSize: "3500000", fileExtension: "jpg" }),
    F("img0000000002", "equipe reunião.png", "rootBeleg1234", "image/png", { fileSize: "5200000", fileExtension: "png" }),
    F("img0000000003", "produto destaque.png", "subFotos12345", "image/png", { fileSize: "2100000", fileExtension: "png" }),
    F("doc0000000001", "contrato.pdf", "rootBeleg1234", "application/pdf"),
    F("imgGrande0001", "THA07274.jpg", "rootBeleg1234", "image/jpeg", { fileSize: "15703413", fileExtension: "jpg" }),
    F("pastaEquipe01", "Equipe", "rootBeleg1234", "application/vnd.google-apps.folder"),
    F("img0000000004", "joao.jpg", "pastaEquipe01", "image/jpeg", { fileSize: "1800000", fileExtension: "jpg" }),
  ];
  const anc = (f, id) => { let cur = f; while (cur) { if (cur.parentId === id) return true; cur = driveFiles.find((x) => x.id === cur.parentId); } return false; };
  const mcp = {
    callTool: async (server, tool, input) => {
      window.__mcpCalls = (window.__mcpCalls || []).concat([{ tool, input }]);
      if (server === "Unsplash") {
        if (tool === "search_photos") { window.__unsplashQueries = (window.__unsplashQueries || []).concat([input.query]); return { payload: { total: 2, results: [
          { id: "us1", description: "Equipe reunida no escritório", color: "#264653", width: 3000, height: 4000, urls: { thumb: "https://images.unsplash.com/t1", small: "https://images.unsplash.com/s1" }, links: { html: "https://unsplash.com/photos/us1" }, user: { name: "Ana Foto", links: { html: "https://unsplash.com/@ana" } } },
          { id: "us2", description: "Pessoa usando notebook", color: "#e9c46a", width: 3000, height: 4000, urls: { thumb: "https://images.unsplash.com/t2" }, links: { html: "https://unsplash.com/photos/us2" }, user: { name: "Beto Lens", links: { html: "https://unsplash.com/@beto" } } } ] } }; }
        if (tool === "download_asset") { window.__unsplashDownloads = (window.__unsplashDownloads || []).concat([input.asset_id]); return { payload: { url: "https://images.unsplash.com/photo-" + input.asset_id + "?q=85" } }; }
      }
      if (server === "Canva" && tool === "upload-asset-from-url") { window.__canvaUploads = (window.__canvaUploads || []).concat([input]); return { payload: { job: { status: "success", asset: { id: "MA" + window.__canvaUploads.length } } } }; }
      if (server === "Canva") {
        if (tool === "list-brand-kits") return { payload: { items: [{ id: "kit1", name: "Beleg Kit" }, { id: "kit2", name: "Outro" }] } };
        if (tool === "create-design") { window.__canvaBrief = input; return { payload: { job_id: "job1", status: "pending", continuation_token: "t1", polling_policy: { wait_seconds: 0 } } }; }
        if (tool === "get-create-design-async-job") return { payload: { job_id: "job1", status: "completed", design: { id: "DTESTE12345", url: "https://canva.link/teste", edit_url: "https://canva.link/teste" } } };
      }
      if (server !== "Google Drive") throw { code: "server_not_connected", message: "x" };
      await new Promise((r) => setTimeout(r, 30));
      if (tool === "search_files") {
        const qy = input.query; let list = driveFiles.filter((f) => f.id !== "raiz");
        const par = qy.match(/parentId = '([^']+)'/); if (par) list = list.filter((f) => f.parentId === par[1]);
        const an = qy.match(/'([^']+)' in ancestors/); if (an) list = list.filter((f) => anc(f, an[1]));
        if (/mimeType = 'application\/vnd.google-apps.folder'/.test(qy) && !/ or /.test(qy)) list = list.filter((f) => f.mimeType.includes("folder"));
        if (/or mimeType contains 'image\/'/.test(qy)) list = list.filter((f) => f.mimeType.includes("folder") || f.mimeType.startsWith("image/"));
        else if (/mimeType contains 'image\/'/.test(qy)) list = list.filter((f) => f.mimeType.startsWith("image/"));
        for (const m of qy.matchAll(/title contains '([^']+)'/g)) list = list.filter((f) => f.title.toLowerCase().includes(m[1].toLowerCase()));
        return { content: [], payload: { files: list } };
      }
      if (tool === "get_file_metadata") { const f = driveFiles.find((x) => x.id === input.fileId); if (!f) throw { code: "tool_error", message: "not found" }; return { content: [], payload: f }; }
      if (tool === "download_file_content") { const f = driveFiles.find((x) => x.id === input.fileId); if (Number(f.fileSize) > 10485760) throw { code: "tool_error", message: "File too large for download, over limit of 10 MB." }; return { content: [{ type: "image", data: png(), mimeType: "image/png" }, { type: "text", text: JSON.stringify({ id: f.id, title: f.title, mimeType: f.mimeType, content: "(file sent separately)" }) }], payload: { id: f.id, title: f.title, mimeType: f.mimeType, content: "(file sent separately)" } }; }
      throw { code: "not_in_manifest", message: tool };
    },
  };
  window.claude = { use: async (n) => ({ db, sample, assets, user, downloads, mcp }[n] ?? null) };
})();
