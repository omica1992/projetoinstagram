import { describe, expect, it } from "vitest";
import { analysisToTags, imageAnalysisSchema, mockImageAnalysis } from "./image-tagging";

describe("análise de imagens", () => {
  it("modo simulado gera tags válidas a partir do nome do arquivo", () => {
    const a = mockImageAnalysis("Equipe na cozinha - pão de fermentação.jpg");
    expect(imageAnalysisSchema.safeParse(a).success).toBe(true);
    expect(a.tags).toEqual(expect.arrayContaining(["equipe", "cozinha", "fermentação"]));
  });
  it("junta tags, pessoas, produtos e ambientes sem duplicar", () => {
    const tags = analysisToTags({
      description: "x", people: ["Mulher sorrindo"], products: ["pão", "Pão"], environments: ["cozinha"], colors: [], mood: "", tags: ["pão", "padaria"],
    });
    expect(tags).toEqual(["pão", "padaria", "mulher sorrindo", "cozinha"]);
  });
});
