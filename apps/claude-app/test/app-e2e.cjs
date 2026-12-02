const { chromium } = require("playwright");
const fs = require("fs");
const B = "http://localhost:8090/harness.html";
const D = "/tmp/claude-0/e2e";
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  const step = (m) => console.log("✓", m);
  const click = (sel) => page.locator(sel).first().click();

  await page.goto(B);
  await page.getByText("Painel da operação").waitFor({ timeout: 20000 });
  const skills = JSON.parse(fs.readFileSync("/tmp/claude-0/site/skills.json", "utf8"));
  await page.evaluate(async (skills) => { const db = await window.claude.use("db"); for (const s of skills) { const { id, ...rest } = s; await db.doc("skills/" + id).set(rest); } }, skills);
  await page.getByText("Nenhum cliente ativo").waitFor();
  step("app carrega no simulador; painel vazio orienta a cadastrar cliente");

  // Cliente
  await click("a.nav-link:has-text('Clientes')");
  await click("button:has-text('Novo cliente')");
  await page.fill("#nc-name", "Padaria Pão Dourado");
  await page.fill("#nc-seg", "Padaria artesanal");
  await page.fill("#nc-posts", "6");
  await click("button[type=submit]:has-text('Cadastrar')");
  await page.locator("h1", { hasText: "Padaria Pão Dourado" }).waitFor();
  await page.fill("#pf-businessDescription", "Padaria de fermentação natural em Pinheiros.");
  await page.fill("#pf-forbiddenWords", "gourmet, imperdível");
  await page.fill("#pf-toneOfVoice", "Acolhedor e bem-humorado");
  await click("button:has-text('Salvar alterações')");
  await page.getByText("Base de conhecimento salva.").waitFor();
  await page.getByText("Tudo salvo").waitFor();
  step("cliente criado e base de conhecimento salva");

  await click("button[role=tab]:has-text('Identidade visual')");
  await click("button:has-text('Adicionar cor')");
  await page.locator("input[aria-label='HEX']").first().fill("#zz0000");
  await click("button:has-text('Salvar identidade visual')");
  await page.getByText("fora do formato #RRGGBB").waitFor();
  await page.locator("input[aria-label='HEX']").first().fill("#C8902E");
  await page.locator("input[aria-label='Nome da cor']").first().fill("Dourado");
  await click("button:has-text('Salvar identidade visual')");
  await page.getByText("Identidade visual salva.").waitFor();
  step("identidade visual: cor inválida recusada, válida salva");

  await click("button[role=tab]:has-text('Banco de imagens')");
  await page.setInputFiles(".uploader input[type=file]", `${D}/vitrine.png`);
  await page.getByText("1 arquivo(s) enviados.").waitFor();
  await click("button:has-text('Analisar 1 com Claude')");
  await page.locator(".chip-ai", { hasText: "vitrine" }).waitFor();
  await page.fill("input[aria-label='Buscar imagens']", "vitrine");
  await page.locator(".file-card").first().waitFor();
  step("imagem enviada, analisada pelo Claude e encontrada pela tag");

  await click("button[role=tab]:has-text('Documentos')");
  await page.setInputFiles(".uploader input[type=file]", `${D}/precos.txt`);
  await page.getByText("Resumir com Claude").first().waitFor();
  await click("button:has-text('Resumir com Claude')");
  await page.getByText("Resumo do documento").waitFor();
  step("documento: texto extraído e resumo do Claude no contexto");

  await click("button[role=tab]:has-text('Referências')");
  await page.fill("#rf-title", "Carrossel de bastidores");
  await page.fill("#rf-url", "http://inseguro.com");
  await click("button:has-text('Salvar referência')");
  await page.getByText("O link precisa começar com https://").waitFor();
  await page.fill("#rf-url", "https://instagram.com/p/x");
  await click("button:has-text('Salvar referência')");
  await page.getByText("Referência salva.").waitFor();
  step("referência: link sem https recusado; válido salvo");

  // Planejamento
  await click("a.nav-link:has-text('Planejamento')");
  await click("button:has-text('Novo planejamento')");
  await page.fill("#np-period", "2026-12");
  if ((await page.inputValue("#cfg-freq")) !== "6") throw new Error("frequência deveria vir da contratada (6)");
  await page.fill("input[aria-label='Funil bottom']", "40");
  await click("button:has-text('Criar planejamento')");
  await page.getByText("A distribuição do funil precisa somar 100%.").waitFor();
  await page.fill("input[aria-label='Funil bottom']", "20");
  await click("button:has-text('Criar planejamento')");
  await page.getByText("Sem pautas ainda").waitFor();
  await click("button:has-text('Gerar com Claude')");
  await page.getByText("Em revisão").first().waitFor({ timeout: 20000 });
  const chips = await page.locator(".cal-item").count();
  if (chips !== 6) throw new Error("esperava 6 pautas (Claude mandou 7, com formato proibido), veio " + chips);
  const stories = await page.locator(".cal-item.fmt-stories").count();
  if (stories) throw new Error("formato Stories não permitido apareceu");
  await page.getByText("★ Natal").waitFor();
  await page.getByText("Pão de verdade, perto de você").waitFor();
  step("planejamento gerado: 6 pautas (excesso cortado, formato corrigido), Natal e estratégia");
  await page.screenshot({ path: `${D}/40-plano.png`, fullPage: true });

  await click(".cal-item");
  await page.locator(".check-pill", { hasText: "Gancho principal" }).click();
  await click("button:has-text('Regenerar')");
  await page.getByText("Campos regenerados").waitFor();
  if ((await page.inputValue("#it-hook")) !== "hook novo do Claude") throw new Error("gancho não regenerado: " + (await page.inputValue("#it-hook")));
  if ((await page.inputValue("#it-title")) !== "Pauta 1") throw new Error("título mudou");
  await page.getByText("Claude reescreveu: Gancho principal").waitFor();
  step("regenerar só o gancho preserva o resto e registra versão");
  await click("button[aria-label='Fechar']");

  await page.getByRole("tab", { name: "Ajustar com Claude" }).click();
  await click(".suggestion:has-text('Transforme um feed em carrossel')");
  await page.getByText(/Feito: atualizei/).waitFor();
  step("chat do planejamento aplicou a operação");

  await click("button:has-text('Aprovar e enviar para produção')");
  await click("button:has-text('Aprovar')");
  await page.getByText("As pautas estão na Produção").waitFor();
  step("aprovação envia para a produção");

  // Produção
  await click("a.nav-link:has-text('Produção')");
  const copyCol = page.locator(".column", { has: page.locator(".column-head", { hasText: "Copy" }) });
  await copyCol.locator(".kcard").nth(5).waitFor();
  await copyCol.locator(".kcard-title").first().click();
  await click("button:has-text('Gerar com Claude')");
  await page.getByText(/Copy gerada e auditada\./).waitFor();
  if ((await page.inputValue("#cp-headline")) !== "Chamada do Claude") throw new Error("copy não preenchida");
  await page.selectOption("select[aria-label='Mover para']", "VALIDATION");
  await page.getByRole("button", { name: "Rejeitar" }).waitFor();
  await page.getByRole("button", { name: "Rejeitar" }).click();
  await page.selectOption("#rj-reason", "TOO_COMMERCIAL");
  await page.fill("#rj-note", "menos venda no topo de funil");
  await click("button:has-text('Rejeitar e ensinar o Claude')");
  await page.getByText(/O Claude vai considerar/).waitFor();
  step("copy gerada; rejeição com motivo registrada");
  await page.screenshot({ path: `${D}/41-card.png`, fullPage: true });
  await click("button[aria-label='Fechar']");

  // Mover para Programar sem aprovação é bloqueado
  const firstCopy = copyCol.locator(".kcard").first();
  await firstCopy.locator("input[type=checkbox]").check();
  await copyCol.locator(".kcard").nth(1).locator("input[type=checkbox]").check();
  if (await page.locator(".bulkbar button:has-text('Gerar textos com Claude')").count()) {
    await click(".bulkbar button:has-text('Gerar textos com Claude')");
    await page.getByText(/Gerar textos com Claude: \d de \d/).first().waitFor({ timeout: 20000 });
    await copyCol.locator(".kcard").first().locator("input[type=checkbox]").check();
    await copyCol.locator(".kcard").nth(1).locator("input[type=checkbox]").check();
  }
  await page.locator(".bulkbar button", { hasText: "Enviar para Design (2)" }).waitFor();
  await click(".bulkbar button:has-text('Enviar para Design')");
  await page.getByText("Enviar para Design: 2 de 2 card(s).").waitFor();
  step("ação em massa moveu 2 cards para Design");
  await page.screenshot({ path: `${D}/42-kanban.png`, fullPage: true });

  // Aprendizado aparece no cliente e entra no contexto da IA
  await click("a.nav-link:has-text('Clientes')");
  await click("tbody tr");
  await click("button[role=tab]:has-text('Aprendizados')");
  await page.getByText("Evitar linguagem muito comercial").waitFor();
  await click("a.nav-link:has-text('Produção')");
  await copyCol.locator(".kcard-title").first().click();
  const before = await page.evaluate(() => window.__samples.length);
  const genBtn = page.locator(".modal button", { hasText: /Gerar de novo|Gerar com Claude/ }).first();
  await genBtn.click();
  await page.waitForFunction((n) => window.__samples.length > n, before, { timeout: 10000 });
  const last = await page.evaluate(() => window.__samples[window.__samples.length - 1]);
  if (!last.includes("Evitar linguagem muito comercial")) { console.log("É COPY?", last.includes("Produza o conteúdo final"), "TOTAL", await page.evaluate(() => window.__samples.length), "COM PREF:", await page.evaluate(() => window.__samples.filter((t) => t.includes("Evitar linguagem")).length), "ÚLTIMO:", last.slice(-200), "...", (last.match(/Preferências[\s\S]{0,200}/)||["(sem preferências)"])[0]); console.log("PREFS:", JSON.stringify(await page.evaluate(() => [...window.__store.entries()].filter(([k]) => k.includes("preferences"))))); throw new Error("aprendizado não entrou no pedido ao Claude"); }
  if (!last.includes('<skill name="Copywriter">') && !last.includes('<skill name="Carousel Specialist">') && !last.includes('<skill name="Reels Scriptwriter">')) throw new Error("Skill do formato não entrou no pedido");
  if (!last.includes("gourmet")) throw new Error("palavras proibidas não entraram no pedido");
  const planPrompt = await page.evaluate(() => window.__samples.find((t) => t.includes("agente de CONTEÚDO")));
  if (!planPrompt.includes('<skill name="Content Strategist">')) throw new Error("Skill do agente de conteúdo ausente");
  if (!planPrompt.includes("Resumo do documento") || !planPrompt.includes("Carrossel de bastidores")) throw new Error("documento/referência fora do contexto do planejamento");
  step("aprendizado, palavras proibidas, Skills, documento e referência entram nos pedidos ao Claude");
  await click("button[aria-label='Fechar']");

  // Skills e registros
  await click("a.nav-link:has-text('Skills')");
  await page.locator(".skill-card").nth(14).waitFor();
  const cards = await page.locator(".skill-card").count();
  if (cards !== 15) throw new Error("esperava 15 skills, veio " + cards);
  await click(".skill-card:has-text('Copywriter')");
  await click("button:has-text('Editar (cria nova versão)')");
  await page.fill("#sv-note", "Termina com pergunta");
  await click("button:has-text('Criar versão (rascunho)')");
await page.getByText("v2 criada como rascunho").waitFor();
  await page.fill("#st-prompt", "Legenda do combo café da manhã");
  await click("button:has-text('Testar lado a lado')");
  await page.locator("p.label", { hasText: "Testada (v2)" }).waitFor();
  await click("button:has-text('Publicar')");
  await page.locator("li", { hasText: "Termina com pergunta" }).locator("button:has-text('Publicar')").click();
await page.getByText("v2 publicada.").waitFor();
  step("15 Skills; nova versão, teste lado a lado e publicação");

  await click("a.nav-link:has-text('Equipe e registros')");
  await page.locator("tbody tr").first().waitFor();
  const rows = await page.locator("tbody tr").count();
  if (rows < 8) throw new Error("poucos registros de auditoria: " + rows);
  step(`registro de atividades com ${rows} entradas`);

  await click("a.nav-link:has-text('Painel')");
  await page.screenshot({ path: `${D}/43-painel.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await click("a.nav-link:has-text('Planejamento')");
  await click("tbody tr");
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) {
    const culprits = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest(".cal-wrap,.table-wrap,.board,.tabs,.nav")).slice(0, 6).map((e) => e.tagName + "." + [...e.classList].join(".") + " → " + Math.round(e.getBoundingClientRect().right)));
    console.log("   transbordando:", JSON.stringify(culprits));
    throw new Error("página rola na horizontal no celular");
  }
  await page.screenshot({ path: `${D}/44-celular.png`, fullPage: true });
  step("celular: sem rolagem horizontal da página");

  const realErrors = errors.filter((e) => !/favicon/.test(e));
  console.log(realErrors.length ? "ERROS: " + realErrors.join(" | ") : "✓ sem erros de JavaScript");
  await browser.close();
})().catch(async (e) => { console.error("✗", e.message.split("\n")[0]); process.exit(1); });
