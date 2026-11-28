const { chromium } = require("playwright");
const D = "/tmp/claude-0/e2e";
(async () => {
  const b = await chromium.launch();
  // Manual em PDF com amostras de cor e textos
  const maker = await b.newPage();
  await maker.setContent(`<h1>Manual da marca Pão Dourado</h1><h2>Paleta</h2><div style="display:flex;gap:10px"><div style="width:120px;height:120px;background:#C8902E"></div><div style="width:120px;height:120px;background:#4A2C1A"></div></div><p>Dourado #C8902E · Café #4A2C1A</p><h2>Tipografia</h2><p>Fraunces para títulos, Inter para textos.</p><div style="page-break-before:always"></div><h2>Grafismos</h2><p>Textura de papel kraft e trigo estilizado.</p>`);
  await maker.pdf({ path: `${D}/manual-marca.pdf` });
  const page = await b.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  const step = (m) => console.log("✓", m);
  await page.goto("http://localhost:8090/harness.html"); await page.getByText("Painel da operação").waitFor();
  await page.evaluate(async () => { const db = await window.claude.use("db"); await db.doc("clients/c1").set({ name: "Padaria Pão Dourado", status: "ACTIVE", profile: {}, brand: { colors: [], photographicStyle: "Luz natural" }, createdAt: "2026-01-01" }); });
  await page.evaluate(() => (location.hash = "cliente-c1"));
  await page.click("button[role=tab]:has-text('Identidade visual')");
  await page.getByText("Sem manual da marca? Preencha à mão.").waitFor();
  step("sem manual: orientação para preencher à mão");

  await page.locator("label:has-text('Anexar manual da marca') input[type=file]").setInputFiles(`${D}/manual-marca.pdf`);
  await page.getByText(/Manual lido: 2 cores e 2 fontes/).waitFor({ timeout: 20000 });
  const imgs = await page.evaluate(() => window.__lastImages);
  if (!(imgs >= 1)) throw new Error("páginas do PDF não foram enviadas como imagem ao Claude");
  const prompt = await page.evaluate(() => window.__samples.find((t) => t.includes("manual da marca")));
  if (!prompt.includes("#C8902E") || !prompt.includes("Fraunces")) throw new Error("texto do PDF não foi enviado ao Claude");
  step(`manual em PDF: texto extraído + ${imgs} página(s) como imagem enviadas ao Claude`);
  await page.locator(".swatch").nth(1).waitFor();
  if ((await page.locator(".swatch").count()) !== 2) throw new Error("cor inválida deveria ser descartada");
  await page.getByText("Não informado ou estimado: estilo fotográfico").waitFor();
  step("prévia: 2 cores válidas (inválida descartada, HEX em maiúsculas), o que faltou no manual");

  await page.click("button:has-text('Aplicar à identidade visual')");
  await page.getByText("Há dados do manual ainda não salvos").waitFor();
  const hex = await page.locator("input[aria-label='HEX']").first().inputValue();
  if (hex !== "#C8902E") throw new Error("cor não aplicada: " + hex);
  if ((await page.inputValue("#br-f1")) !== "Fraunces") throw new Error("fonte não aplicada");
  if ((await page.inputValue("#br-textures")).indexOf("kraft") < 0) throw new Error("texturas não aplicadas");
  if ((await page.inputValue("#br-photographicStyle")) !== "Luz natural") throw new Error("campo vazio no manual apagou o valor existente");
  step("aplicar preenche paleta, fontes, texturas e uso do logo; mantém o que o manual não trazia");
  await page.click("button:has-text('Salvar identidade visual')");
  await page.getByText("Identidade visual salva.").waitFor();
  const saved = await page.evaluate(() => window.__store.get("clients/c1").brand);
  if (saved.colors.length !== 2 || saved.primaryFont !== "Fraunces" || !saved.manualFileId) throw new Error("não salvou: " + JSON.stringify(saved));
  step("identidade salva com a origem no manual");

  await page.locator("label:has-text('Escolher arquivos') input[type=file]").first().setInputFiles(`${D}/fonte-marca.ttf`);
  await page.locator(".font-row").waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".font-sample")).fontFamily.includes("fonte-"), null, { timeout: 10000 });
  step("arquivo de fonte enviado, com prévia renderizada na própria fonte");

  await page.locator("input[aria-label='HEX']").first().fill("#111111");
  await page.click("button:has-text('Salvar identidade visual')");
  await page.waitForFunction(() => window.__store.get("clients/c1").brand.colors[0].hex === "#111111");
  step("edição manual continua funcionando depois do manual");
  await page.screenshot({ path: `${D}/50-identidade.png`, fullPage: true });
  console.log(errors.length ? "ERROS: " + errors.join(" | ") : "✓ sem erros de JavaScript");
  await b.close();
})().catch((e) => { console.error("✗", e.message.split("\n")[0]); process.exit(1); });
