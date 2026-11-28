const { chromium } = require("playwright");
const B = "http://localhost:8090/harness.html";
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const step = (m) => console.log("✓", m);
  try {
    await page.goto(B); await page.getByText("Painel da operação").waitFor();
    await page.evaluate(async () => {
      const db = await window.claude.use("db");
      await db.doc("clients/c1").set({ name: "Beleg", status: "ACTIVE", profile: {}, brand: {}, createdAt: "2026-01-01" });
      await db.doc("contents/x1").set({ clientId: "c1", status: "COPY", title: "Post teste", date: "2026-12-02", format: "FEED", body: {}, copy: { caption: "Legenda original" }, createdAt: "2026-11-01" });
    });
    await page.evaluate(() => (location.hash = "producao-x1"));
    const dlg = page.getByRole("dialog", { name: "Post teste" });
    await dlg.waitFor();
    const caption = dlg.locator("textarea").first();
    await caption.fill("Legenda editada que não pode sumir");
    await page.mouse.click(10, 450); // fora da janela
    await page.waitForTimeout(300);
    if (!(await dlg.isVisible())) throw new Error("clicar fora fechou a janela");
    if ((await caption.inputValue()) !== "Legenda editada que não pode sumir") throw new Error("texto perdido");
    step("clicar fora não fecha e não perde a edição");
    await dlg.getByText("Não salvo").waitFor();
    await page.click("button[aria-label='Fechar']");
    await page.getByText("Há alterações não salvas.").waitFor();
    await page.click("button:has-text('Continuar editando')");
    if ((await caption.inputValue()) !== "Legenda editada que não pode sumir") throw new Error("texto perdido ao continuar");
    await page.keyboard.press("Escape"); // dentro do campo: não fecha
    await page.waitForTimeout(200);
    if (!(await dlg.isVisible())) throw new Error("Esc no campo fechou");
    step("✕ com alterações pergunta antes; continuar editando mantém o texto; Esc no campo não fecha");
    await page.click("button[aria-label='Fechar']");
    await page.click("button:has-text('Descartar e fechar')");
    await dlg.waitFor({ state: "detached" });
    step("descartar e fechar fecha a janela");
    await page.evaluate(() => (location.hash = "producao"));
    await page.waitForTimeout(200);
    await page.evaluate(() => (location.hash = "producao-x1"));
    await dlg.waitFor();
    await page.click("button[aria-label='Fechar']");
    await dlg.waitFor({ state: "detached" });
    step("sem alterações fecha direto");
    if (errors.length) throw new Error(errors.join("\n"));
    step("sem erros de JavaScript");
  } catch (e) { console.log("✗", e.message); process.exitCode = 1; }
  await browser.close();
})();
