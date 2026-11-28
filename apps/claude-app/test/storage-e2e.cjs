const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  const step = (m) => console.log("✓", m);
  await page.goto("http://localhost:8090/harness.html"); await page.getByText("Painel da operação").waitFor();
  // foto grande (3600×2400, com ruído — como uma foto de câmera)
  const big = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 3600; c.height = 2400; const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 3600, 2400); g.addColorStop(0, "#c8902e"); g.addColorStop(1, "#203040"); x.fillStyle = g; x.fillRect(0, 0, 3600, 2400);
    const d = x.getImageData(0, 0, 3600, 2400); for (let i = 0; i < d.data.length; i += 4) { const n = (Math.random() - 0.5) * 30; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } x.putImageData(d, 0, 0);
    const url = c.toDataURL("image/png");
    const db = await window.claude.use("db");
    await db.doc("clients/c1").set({ name: "Beleg", status: "ACTIVE", profile: {}, brand: {}, createdAt: "2026-01-01" });
    await db.doc("clients/c1/files/old1").set({ kind: "IMAGE", title: "Antiga", assetId: "velho", url, mimeType: "image/png", size: Math.round(url.length * 0.75), width: 3600, height: 2400, aiStatus: "DONE", tags: [], createdAt: "2026-01-01" });
    return url.split(",")[1];
  });
  const buf = Buffer.from(big, "base64");
  await page.evaluate(() => (location.hash = "cliente-c1"));
  await page.click("button[role=tab]:has-text('Banco de imagens')");
  await page.getByRole("meter", { name: "Uso do armazenamento" }).waitFor();
  step("medidor de armazenamento no banco de imagens");
  await page.locator(".uploader input[type=file]").setInputFiles({ name: "foto-camera.png", mimeType: "image/png", buffer: buf });
  await page.getByText(/1 arquivo\(s\) enviados\. Otimização economizou/).waitFor({ timeout: 20000 });
  const up = await page.evaluate(async () => { const db = await window.claude.use("db"); const s = await db.collection("clients/c1/files").get(); return s.docs.map((d) => d.data()).find((f) => f.title === "foto-camera"); });
  if (up.width !== 2160 || up.mimeType !== "image/jpeg" || up.size > buf.length / 3) throw new Error("otimização no envio: " + JSON.stringify({ w: up.width, t: up.mimeType, s: up.size, orig: buf.length }));
  step(`envio otimizado: ${(buf.length / 1048576).toFixed(1)} MB → ${(up.size / 1048576).toFixed(2)} MB, 2160 px, JPEG`);
  await page.check("input[aria-label='Selecionar Antiga']");
  await page.click(".bulkbar button:has-text('Otimizar')");
  await page.getByText(/Espaço liberado:/).waitFor({ timeout: 20000 });
  const old = await page.evaluate(async () => { const db = await window.claude.use("db"); return { f: (await db.doc("clients/c1/files/old1").get()).data(), del: window.__deleted }; });
  if (old.f.assetId === "velho" || old.f.width !== 2160 || !old.del.includes("velho")) throw new Error("otimizar existentes: " + JSON.stringify({ a: old.f.assetId, w: old.f.width, d: old.del }));
  step("otimizar imagens já guardadas troca o arquivo e apaga o original");
  console.log(errors.length ? "ERROS: " + errors.join(" | ") : "✓ sem erros de JavaScript");
  await b.close();
})().catch((e) => { console.error("✗", e.message.split("\n")[0]); process.exit(1); });
