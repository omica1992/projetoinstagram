const { chromium } = require("playwright");
const B = "http://localhost:8090/harness.html";
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const step = (m) => console.log("✓", m);
  const open = async (as, seed, level) => {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(([a, s, l]) => { if (a) window.__as = a; if (s) window.__seed = s; if (l) window.__asLevel = l; }, [as, seed, level]);
    await page.goto(B);
    return page;
  };
  try {
    // 1) Proprietário prepara clientes, conteúdos e vê as pessoas que já acessaram
    let page = await open();
    await page.getByText("Painel da operação").waitFor();
    await page.evaluate(async () => {
      const db = await window.claude.use("db");
      await db.doc("clients/c1").set({ name: "Beleg", status: "ACTIVE", profile: {}, brand: {}, createdAt: "2026-01-01" });
      await db.doc("clients/c2").set({ name: "Padaria", status: "ACTIVE", profile: {}, brand: {}, createdAt: "2026-01-01" });
      await db.doc("contents/v1").set({ clientId: "c1", status: "VALIDATION", title: "Post para aprovar", date: "2026-12-10", format: "FEED", body: {}, copy: { caption: "Legenda do post" }, versions: [{ n: 1 }, { n: 2 }], createdAt: "2026-11-01" });
      await db.doc("contents/v2").set({ clientId: "c1", status: "VALIDATION", title: "Outro post", date: "2026-12-12", format: "FEED", body: {}, copy: { caption: "Outra legenda" }, createdAt: "2026-11-01" });
      await db.doc("contents/x2").set({ clientId: "c2", status: "VALIDATION", title: "Post da padaria", date: "2026-12-11", format: "FEED", body: {}, createdAt: "2026-11-01" });
      await db.doc("plans/pl1").set({ clientId: "c1", year: 2026, month: 12, status: "IN_REVIEW", config: { frequency: 2, formats: ["FEED"], funnel: { top: 50, middle: 30, bottom: 20 }, objectives: [], weekdays: [1], flexibleDates: true }, strategy: { positioningFocus: "Foco" }, createdAt: "2026-11-01" });
      await db.doc("contents/i1").set({ clientId: "c1", planId: "pl1", status: "IDEA", title: "Pauta 1", date: "2026-12-03", format: "FEED", body: {}, createdAt: "2026-11-01" });
      await db.doc("members/u-cli").set({ firstSeen: "2026-11-20T10:00:00Z", lastSeen: "2026-11-20T10:00:00Z", level: "collab" });
      await db.doc("members/u-ana").set({ firstSeen: "2026-11-20T10:00:00Z", lastSeen: "2026-11-21T10:00:00Z", level: "collab" });
    });
    // 2) Pessoa nova fica pendente
    let seed = await page.evaluate(() => window.__mockDump());
    let other = await open("u-ana", seed);
    await other.getByText("Acesso aguardando liberação").waitFor();
    if (await other.locator(".nav-link").count()) throw new Error("pendente não deveria ver o menu");
    await other.close();
    step("quem ainda não foi liberado vê a tela de aguardando liberação");
    // 3) Usuários e permissões
    await page.evaluate(() => (location.hash = "usuarios"));
    await page.getByRole("heading", { name: "Usuários e permissões" }).waitFor();
    await page.getByText("2 pessoas aguardam liberação.").waitFor();
    await page.selectOption("select[aria-label='Tipo de Pessoa u-cli']", "CLIENT");
    await page.click("button[aria-label='Clientes de Pessoa u-cli']");
    await page.locator(".cpick-item", { hasText: "Beleg" }).locator("input").check();
    await page.click(".cpick-pop button:has-text('Aplicar')");
    await page.selectOption("select[aria-label='Status de Pessoa u-cli']", "ACTIVE");
    await page.click("button[aria-label='Clientes de Pessoa u-ana']");
    await page.locator(".cpick-item", { hasText: "Padaria" }).locator("input").check();
    await page.click(".cpick-pop button:has-text('Aplicar')");
    await page.selectOption("select[aria-label='Status de Pessoa u-ana']", "ACTIVE");
    await page.waitForTimeout(300);
    const acc = await page.evaluate(async () => { const db = await window.claude.use("db"); return [(await db.doc("access/u-cli").get()).data(), (await db.doc("access/u-ana").get()).data()]; });
    if (acc[0].kind !== "CLIENT" || acc[0].status !== "ACTIVE" || acc[0].clientIds.join() !== "c1") throw new Error("u-cli: " + JSON.stringify(acc[0]));
    if (acc[1].kind !== "TEAM" || acc[1].clientIds.join() !== "c2") throw new Error("u-ana: " + JSON.stringify(acc[1]));
    step("liberar acesso, definir tipo (equipe/cliente) e clientes vinculados");
    await page.fill("input[aria-label='Adicionar pessoa da organização']", "Nova");
    await page.click(".add-person-hits button:has-text('Nova Pessoa')");
    await page.getByText(/Nova Pessoa adicionado/).waitFor();
    await page.getByText("ainda não entrou").waitFor();
    step("pré-cadastro de alguém da organização (para Leitores, que não registram o próprio acesso)");
    // 4) Equipe com cliente vinculado vê só aquele cliente
    seed = await page.evaluate(() => window.__mockDump());
    other = await open("u-ana", seed);
    await other.getByText("Painel da operação").waitFor();
    await other.evaluate(() => (location.hash = "clientes"));
    await other.getByText("Padaria").first().waitFor();
    if (await other.getByText("Beleg").count()) throw new Error("u-ana não deveria ver Beleg");
    if (await other.locator(".nav-link", { hasText: "Usuários" }).count()) throw new Error("colaborador não gerencia usuários");
    await other.close();
    step("colaborador da equipe vê só os clientes vinculados e não gerencia usuários");
    // 5) Usuário do cliente: portal
    const cli = await open("u-cli", seed);
    await cli.getByText("aguardando sua aprovação", { exact: true }).waitFor();
    const nav = await cli.locator(".nav-link").allInnerTexts();
    if (nav.join("|") !== "Início|Aprovações|Planejamento|Calendário") throw new Error("menu do portal: " + nav);
    await cli.evaluate(() => (location.hash = "producao"));
    await cli.getByText("aguardando sua aprovação", { exact: true }).waitFor();
    step("usuário do cliente entra no portal simplificado (sem Produção, Clientes, Skills)");
    await cli.click(".nav-link:has-text('Aprovações')");
    await cli.getByText("Post para aprovar").waitFor();
    if (await cli.getByText("Post da padaria").count()) throw new Error("cliente vê post de outro cliente");
    const card = cli.locator(".approve-card", { hasText: "Post para aprovar" });
    await card.getByText("versão 2").waitFor();
    await card.getByRole("button", { name: "Aprovar" }).click();
    await cli.getByText("Post aprovado.").waitFor();
    const card2 = cli.locator(".approve-card", { hasText: "Outro post" });
    await card2.getByRole("button", { name: "Pedir ajustes" }).click();
    await card2.getByRole("button", { name: "Ajustar o texto" }).click();
    await card2.locator("textarea").fill("Trocar a chamada por algo mais direto");
    await card2.getByRole("button", { name: "Enviar pedido de ajuste" }).click();
    await cli.getByText("Pedido de ajuste enviado.").waitFor();
    await cli.getByRole("button", { name: "Pedir ajustes" }).first().click(); // planejamento
    await cli.locator(".approve-plan textarea").fill("Incluir a promoção de Natal");
    await cli.click("button:has-text('Enviar pedido de ajuste')");
    await cli.getByText("Pedido de ajuste enviado para a Mibia Digital.").waitFor();
    await cli.click("button:has-text('Aprovar planejamento')");
    await cli.getByText(/Planejamento aprovado/).waitFor();
    const st = await cli.evaluate(async () => { const db = await window.claude.use("db"); const g = async (p) => (await db.doc(p).get()).data(); return { v1: await g("contents/v1"), v2: await g("contents/v2"), i1: await g("contents/i1"), pl: await g("plans/pl1"), audit: (await db.collection("audit").get()).docs.map((d) => d.data()) }; });
    const a1 = st.v1.approvals.at(-1), a2 = st.v2.approvals.at(-1);
    if (st.v1.status !== "APPROVED" || !a1.byClient || a1.version !== 2 || a1.by !== "u-cli") throw new Error("aprovação: " + JSON.stringify(st.v1));
    if (st.v2.status !== "COPY" || a2.decision !== "REJECTED" || a2.target !== "COPY") throw new Error("ajuste: " + JSON.stringify(st.v2));
    if (st.pl.status !== "APPROVED" || st.i1.status !== "COPY" || st.pl.clientFeedback.length !== 2) throw new Error("plano: " + JSON.stringify(st.pl));
    if (!st.audit.some((a) => a.action === "content.client.approve" && a.origem === "cliente")) throw new Error("auditoria");
    step("cliente aprova post (com a versão), pede ajuste no texto, pede ajustes e aprova o planejamento — tudo auditado");
    const after = await cli.evaluate(() => window.__mockDump());
    await cli.close();
    // 6) Equipe recebe o lembrete do pedido de ajuste
    const team = await open(undefined, after);
    await team.getByText("Painel da operação").waitFor();
    await team.click(".notif-btn");
    await team.getByRole("tab", { name: /Lembretes/ }).click();
    await team.getByText("Cliente pediu ajuste no texto: Outro post").waitFor();
    await team.close();
    step("equipe vê o lembrete do ajuste pedido pelo cliente");
    // 7) Leitor do cliente: só consulta
    const reader = await open("u-cli", seed, "reader");
    await reader.evaluate(() => (location.hash = "aprovacoes"));
    await reader.getByText("Seu acesso é só de consulta: você vê os conteúdos").waitFor();
    if (await reader.getByRole("button", { name: "Aprovar" }).count()) throw new Error("leitor não aprova");
    await reader.close();
    step("leitor do cliente vê, mas não aprova");
    if (errors.length) throw new Error(errors.join("\n"));
    step("sem erros de JavaScript");
  } catch (e) { console.log("✗", e.message); process.exitCode = 1; }
  await browser.close();
})();
