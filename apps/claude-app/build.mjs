// Gera dist/: index.html (página), app.js (aplicação) e pdf.worker.min.js (leitura de PDF)
import { build } from "esbuild";
import fs from "node:fs";

fs.mkdirSync("dist", { recursive: true });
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
console.log("dist/ pronto:", fs.readdirSync("dist").map((f) => `${f} (${Math.round(fs.statSync("dist/" + f).size / 1024)} KB)`).join(", "));
