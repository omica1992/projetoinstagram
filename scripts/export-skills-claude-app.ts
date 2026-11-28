/** Converte as Skills (packages/ai/skills/*.md) para o formato do app do Claude (coleção "skills"). */
import fs from "node:fs";
import path from "node:path";
import { loadSkillFiles } from "@mibia/ai";

const out = process.argv[2] ?? "apps/claude-app/test/skills.json";
const at = new Date().toISOString();
const docs = loadSkillFiles(path.resolve("packages/ai/skills")).map((s) => ({
  id: s.slug,
  slug: s.slug,
  name: s.name,
  group: s.group,
  active: true,
  activeVersion: 1,
  versions: [{
    version: 1, status: "PUBLISHED", note: "Versão inicial", at, by: null,
    description: s.description, expertise: s.expertise, requiredContext: s.requiredContext, methodology: s.methodology,
    qualityCriteria: s.qualityCriteria, constraints: s.constraints, outputFormat: s.outputFormat, examples: s.examples,
    validationRules: s.validationRules, allowedTools: s.allowedTools, modelTier: s.modelTier,
  }],
}));
fs.writeFileSync(out, JSON.stringify(docs, null, 1));
console.log(`${docs.length} Skills → ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
