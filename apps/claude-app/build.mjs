// Gera dist/: index.html (página), app.js (aplicação) e pdf.worker.min.js (leitura de PDF)
import { build } from "esbuild";
import fs from "node:fs";

fs.mkdirSync("dist", { recursive: true });
const fonts = fs.readdirSync("public/fonts").filter((f) => f.endsWith(".woff2")).sort();
fs.writeFileSync("src/lib/font-files.json", JSON.stringify(fonts));
await build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  format: "iife",
  target: "es2020",
  outfile: "dist/app.js",
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
});
fs.copyFileSync("public/index.html", "dist/index.html");
fs.copyFileSync("node_modules/pdfjs-dist/build/pdf.worker.min.js", "dist/pdf.worker.min.js");
// Fontes do Google (latin, woff2) publicadas junto: a exportação em PNG embute os arquivos sem depender de site externo
fs.mkdirSync("dist/fonts", { recursive: true });
for (const f of fonts) fs.copyFileSync("public/fonts/" + f, "dist/fonts/" + f);
console.log("dist/ pronto:", fs.readdirSync("dist").filter((f) => f !== "fonts").map((f) => `${f} (${Math.round(fs.statSync("dist/" + f).size / 1024)} KB)`).join(", "));
