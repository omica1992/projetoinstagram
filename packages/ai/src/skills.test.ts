import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadSkillFiles, parseSkillMarkdown, renderSkillInstructions } from "./skills";

const dir = path.resolve(__dirname, "../skills");

describe("biblioteca de Skills", () => {
  const skills = loadSkillFiles(dir);

  it("carrega as 15 Skills iniciais com estrutura completa", () => {
    expect(skills).toHaveLength(15);
    expect(new Set(skills.map((s) => s.slug)).size).toBe(15);
    for (const s of skills) {
      expect(s.methodology.length).toBeGreaterThan(50);
      expect(s.examples.length).toBeGreaterThan(20);
    }
  });

  it("cobre os 4 grupos da especificação", () => {
    const groups = skills.reduce<Record<string, number>>((acc, s) => {
      acc[s.group] = (acc[s.group] ?? 0) + 1;
      return acc;
    }, {});
    expect(groups).toEqual({ STRATEGY: 5, CREATION: 5, VISUAL: 3, QUALITY: 2 });
  });

  it("renderiza instruções com metodologia e restrições", () => {
    const text = renderSkillInstructions(skills[0]);
    expect(text).toContain("## Metodologia");
    expect(text).toContain("## Restrições");
  });

  it("rejeita Skill sem campos obrigatórios", () => {
    expect(() => parseSkillMarkdown("---\nslug: x\n---\n## Metodologia\nabc")).toThrow(/Skill inválida/);
  });
});
