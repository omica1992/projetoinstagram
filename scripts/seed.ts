/**
 * Seed de desenvolvimento: agência, usuário admin, cliente de exemplo,
 * rotas de modelo, automações e as 15 Skills iniciais (versão 1 publicada).
 * Idempotente: pode rodar várias vezes.
 *
 * Uso: pnpm db:seed
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { prisma } from "@mibia/db";
import { loadSkillFiles } from "@mibia/ai";

const here = path.dirname(fileURLToPath(import.meta.url));
const SKILLS_DIR = path.resolve(here, "../packages/ai/skills");

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@mibia.local";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "mibia123";

const MODEL_ROUTES: { task: string; model: string; effort: string }[] = [
  { task: "PLAN_GENERATION", model: "claude-opus-5-5", effort: "high" },
  { task: "STRATEGY", model: "claude-opus-5-5", effort: "high" },
  { task: "PERFORMANCE_ANALYSIS", model: "claude-opus-5-5", effort: "high" },
  { task: "COPY_GENERATION", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "SCRIPT_GENERATION", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "DESIGN_GENERATION", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "TREND_RESEARCH", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "CHAT", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "REVIEW", model: "claude-haiku-5-5", effort: "low" },
  { task: "CLASSIFICATION", model: "claude-haiku-5-5", effort: "low" },
  { task: "IMAGE_TAGGING", model: "claude-haiku-5-5", effort: "low" },
  { task: "DOCUMENT_READING", model: "claude-sonnet-5-5", effort: "low" },
  { task: "COMPETITOR_ANALYSIS", model: "claude-sonnet-5-5", effort: "medium" },
  { task: "SKILL_TEST", model: "claude-sonnet-5-5", effort: "medium" },
];

const AUTOMATIONS = [
  { kind: "DAILY_ALERTS", cron: "0 7 * * *" },
  { kind: "WEEKLY_TRENDS", cron: "0 6 * * 1" },
  { kind: "MONTHLY_REPORT", cron: "0 8 1 * *" },
];

async function main() {
  const agency =
    (await prisma.agency.findFirst({ where: { name: "Mibia Digital" } })) ??
    (await prisma.agency.create({ data: { name: "Mibia Digital" } }));

  await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {},
    create: {
      agencyId: agency.id,
      name: "Administrador",
      email: ADMIN_EMAIL,
      passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 10),
      role: "ADMIN",
    },
  });

  for (const r of MODEL_ROUTES) {
    await prisma.modelRoute.upsert({
      where: { agencyId_task: { agencyId: agency.id, task: r.task } },
      update: {},
      create: { agencyId: agency.id, ...r },
    });
  }
  for (const a of AUTOMATIONS) {
    await prisma.automation.upsert({
      where: { agencyId_kind: { agencyId: agency.id, kind: a.kind } },
      update: {},
      create: { agencyId: agency.id, ...a },
    });
  }

  // Skills: cria a Skill e a versão 1 a partir dos arquivos, se ainda não existir
  const skills = loadSkillFiles(SKILLS_DIR);
  for (const def of skills) {
    const existing = await prisma.skill.findUnique({
      where: { agencyId_slug: { agencyId: agency.id, slug: def.slug } },
    });
    if (existing) continue;
    const skill = await prisma.skill.create({
      data: { agencyId: agency.id, slug: def.slug, name: def.name, group: def.group },
    });
    const version = await prisma.skillVersion.create({
      data: {
        skillId: skill.id,
        version: 1,
        description: def.description,
        expertise: def.expertise,
        requiredContext: def.requiredContext,
        methodology: def.methodology,
        qualityCriteria: def.qualityCriteria,
        constraints: def.constraints,
        outputFormat: def.outputFormat,
        allowedTools: def.allowedTools,
        examples: def.examples,
        validationRules: def.validationRules,
        defaultModelTier: def.modelTier,
        status: "PUBLISHED",
        changeNote: "Versão inicial",
      },
    });
    await prisma.skill.update({ where: { id: skill.id }, data: { activeVersionId: version.id } });
  }

  // Cliente de exemplo para testar os fluxos
  const demo = await prisma.client.findFirst({ where: { agencyId: agency.id, name: "Padaria Pão Dourado (exemplo)" } });
  if (!demo) {
    await prisma.client.create({
      data: {
        agencyId: agency.id,
        name: "Padaria Pão Dourado (exemplo)",
        segment: "Alimentação — padaria artesanal",
        contractedPostsPerMonth: 12,
        profile: {
          create: {
            businessDescription: "Padaria artesanal de bairro com fermentação natural, cafés especiais e encomendas para festas.",
            productsServices: "Pães de fermentação natural, doces, café da manhã, encomendas de tortas e salgados.",
            differentiators: "Fermentação natural de 48 h, ingredientes locais, forno a lenha.",
            region: "Pinheiros, São Paulo – SP",
            marketingGoals: "Aumentar pedidos de encomendas e o movimento no café da manhã durante a semana.",
            positioning: "A padaria de bairro que leva o pão a sério.",
            targetAudience: "Moradores e trabalhadores da região, 25–55 anos, que valorizam comida de verdade.",
            toneOfVoice: "Acolhedor, próximo e bem-humorado, sem exageros.",
            recommendedWords: ["artesanal", "fresquinho", "fermentação natural", "feito aqui"],
            forbiddenWords: ["o melhor do mundo", "promoção imperdível", "gourmet"],
            objections: "Preço acima de padarias comuns; achar que pão de fermentação natural é azedo.",
            currentOffers: "Combo café da manhã de segunda a sexta até 10h.",
          },
        },
        brand: {
          create: {
            colors: [
              { name: "Dourado", hex: "#C8902E", role: "primary" },
              { name: "Café", hex: "#4A2C1A", role: "secondary" },
              { name: "Creme", hex: "#F6EBDD", role: "neutral" },
            ],
            primaryFont: "Fraunces",
            secondaryFont: "Inter",
            photographicStyle: "Luz natural, close nos produtos, mãos trabalhando a massa.",
            graphicStyle: "Minimalista, texturas de papel kraft.",
          },
        },
      },
    });
  }

  console.log(`Seed concluído. Login: ${ADMIN_EMAIL} / ${process.env.SEED_ADMIN_PASSWORD ? "(senha definida no ambiente)" : ADMIN_PASSWORD}`);
  console.log(`Skills carregadas: ${skills.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
