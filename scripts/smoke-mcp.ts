/**
 * Teste ponta a ponta do conector MCP com o cliente oficial do protocolo (o mesmo que o Claude usa).
 * Requer: banco com seed e o servidor MCP rodando (pnpm --filter @mibia/mcp start). Uso: pnpm smoke:mcp
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { prisma } from "@mibia/db";
import { generateToken } from "@mibia/core";
import { DEFAULT_PLAN_CONFIG } from "@mibia/core/planning";
import { mockItems } from "@mibia/ai";
import { buildClientKey, getStorage } from "@mibia/storage";

const BASE = process.env.MCP_TEST_URL ?? "http://localhost:3001";
const check = (c: unknown, m: string) => { if (!c) throw new Error("FALHOU: " + m); console.log("✓", m); };

async function connect(token: string) {
  const client = new Client({ name: "teste-mibia", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp/${token}`)));
  return client;
}
type R = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await c.callTool({ name, arguments: args })) as R;
  return { ...r, text: r.content.filter((x) => x.type === "text").map((x) => x.text).join("\n") };
}

async function main() {
  const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@mibia.local" } });
  const t = generateToken();
  const tokenRow = await prisma.apiToken.create({ data: { userId: admin.id, name: "teste", tokenHash: t.hash, prefix: t.prefix } });
  const testClient = await prisma.client.create({ data: { agencyId: admin.agencyId, name: "Cliente Teste MCP", profile: { create: { forbiddenWords: ["barato"], toneOfVoice: "Leve" } } } });
  const approverToken = generateToken();
  const approver = await prisma.user.create({ data: { agencyId: admin.agencyId, name: "Aprovador MCP", email: `aprov-mcp-${Date.now()}@teste.local`, passwordHash: "x", role: "CLIENT_APPROVER" } });
  await prisma.apiToken.create({ data: { userId: approver.id, name: "t", tokenHash: approverToken.hash, prefix: approverToken.prefix } });
  try {
    // Token inválido
    let rejected = false;
    try { await connect("mibia_invalido"); } catch { rejected = true; }
    check(rejected, "token inválido é recusado");

    const c = await connect(t.token);
    const tools = (await c.listTools()).tools.map((x) => x.name);
    check(tools.length === 21 && tools.includes("salvar_planejamento") && tools.includes("ver_imagem"), `conector expõe ${tools.length} ferramentas`);
    const instr = c.getInstructions();
    check(instr?.includes("obter_contexto_cliente"), "instruções de uso enviadas ao Claude na conexão");

    const clients = JSON.parse((await call(c, "listar_clientes")).text);
    check(clients.some((x: { id: string }) => x.id === testClient.id), "listar_clientes traz os clientes da agência");
    const ctx = await call(c, "obter_contexto_cliente", { cliente_id: testClient.id });
    check(ctx.text.includes("PROIBIDAS") && ctx.text.includes("barato"), "obter_contexto_cliente traz palavras proibidas");
    const skill = await call(c, "obter_skill", { slug: "content-strategist" });
    check(skill.text.includes("## Metodologia") && skill.text.includes("Content Strategist"), "obter_skill carrega a metodologia da Skill");

    const created = await call(c, "criar_planejamento", { cliente_id: testClient.id, ano: 2027, mes: 1, configuracao: { ...DEFAULT_PLAN_CONFIG, frequency: 6 } });
    const planId = JSON.parse(created.text).planejamento_id as string;
    check(planId, "criar_planejamento cria o planejamento");
    const dup = await call(c, "criar_planejamento", { cliente_id: testClient.id, ano: 2027, mes: 1, configuracao: { ...DEFAULT_PLAN_CONFIG, frequency: 6 } });
    check(dup.isError && dup.text.includes("Já existe"), "não duplica planejamento do mesmo mês");

    const items = mockItems("Cliente Teste MCP", { ...DEFAULT_PLAN_CONFIG, frequency: 7 }, 2027, 1);
    items[0] = { ...items[0], date: "2027-02-15", format: "STORIES" };
    const saved = await call(c, "salvar_planejamento", { planejamento_id: planId, pautas: items, estrategia: { posicionamento: "Leveza", pilares: ["Dicas"], revisao: "Equilibrado" }, datas: [{ data: "2027-01-01", titulo: "Ano Novo" }] });
    const plan = await prisma.contentPlan.findUniqueOrThrow({ where: { id: planId }, include: { contents: true, calendarEvents: true } });
    check(!saved.isError && plan.status === "IN_REVIEW" && plan.contents.length === 6, `salvar_planejamento grava 6 pautas (enviadas 7) e deixa em revisão`);
    check(plan.contents.every((x) => x.plannedDate!.toISOString().startsWith("2027-01") && x.format !== "STORIES"), "datas fora do mês e formatos não permitidos foram corrigidos");
    check(plan.calendarEvents.length === 1, "datas comemorativas gravadas");

    const plano = JSON.parse((await call(c, "obter_planejamento", { planejamento_id: planId })).text);
    const first = plano.pautas[0];
    await call(c, "atualizar_pauta", { pauta_id: first.id, alteracoes: { hook: "Gancho novo do Claude" }, motivo: "mais direto" });
    const updated = await prisma.content.findUniqueOrThrow({ where: { id: first.id }, include: { currentVersion: true, versions: true } });
    check((updated.currentVersion!.body as { hook: string }).hook === "Gancho novo do Claude" && updated.versions.length === 2 && updated.title === first.title, "atualizar_pauta muda só o gancho e cria versão");

    // Documento e imagem pendentes
    const dkey = buildClientKey(testClient.id, "documents", "precos.txt");
    await getStorage().put(dkey, Buffer.from("Combo café R$ 19,90"), "text/plain");
    const doc = await prisma.clientDocument.create({ data: { clientId: testClient.id, title: "precos.txt", fileKey: dkey, mimeType: "text/plain", sizeBytes: 20 } });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const ikey = buildClientKey(testClient.id, "images", "vitrine.png");
    await getStorage().put(ikey, png, "image/png");
    const img = await prisma.asset.create({ data: { clientId: testClient.id, kind: "IMAGE", title: "vitrine", fileKey: ikey, mimeType: "image/png", sizeBytes: png.length } });
    const pend = JSON.parse((await call(c, "listar_pendencias", { cliente_id: testClient.id })).text);
    check(pend.imagens.length === 1 && pend.documentos.length === 1, "listar_pendencias mostra imagem e documento aguardando o Claude");
    const read = await call(c, "ler_documento", { documento_id: doc.id });
    check(read.text.includes("R$ 19,90"), "ler_documento devolve o texto");
    await call(c, "salvar_resumo_documento", { documento_id: doc.id, resumo: "Tabela de preços", fatos_chave: ["Combo café custa R$ 19,90"] });
    const seen = (await c.callTool({ name: "ver_imagem", arguments: { imagem_id: img.id } })) as R;
    check(seen.content.some((x) => x.type === "image" && x.data === png.toString("base64")), "ver_imagem entrega a imagem para o Claude analisar");
    await call(c, "salvar_analise_imagem", { imagem_id: img.id, descricao: "Vitrine com pães", tags: ["Vitrine", "pão", "vitrine"] });
    const tagged = await prisma.asset.findUniqueOrThrow({ where: { id: img.id } });
    check(tagged.aiStatus === "DONE" && tagged.aiTags.join(",") === "vitrine,pão", "análise da imagem salva (tags normalizadas)");
    const ctx2 = await call(c, "obter_contexto_cliente", { cliente_id: testClient.id, blocos: ["documents"] });
    check(ctx2.text.includes("R$ 19,90"), "resumo do documento passa a fazer parte do contexto");

    await call(c, "registrar_preferencia", { cliente_id: testClient.id, categoria: "tom", preferencia: "Evitar linguagem muito comercial" });
    check(await prisma.clientPreference.count({ where: { clientId: testClient.id, source: "CLAUDE" } }) === 1, "registrar_preferencia grava aprendizado");
    const painel = JSON.parse((await call(c, "painel_operacao")).text);
    check(painel.indicadores && Array.isArray(painel.alertas), "painel_operacao traz indicadores e alertas");

    // Permissões
    const ca = await connect(approverToken.token);
    const denied = await call(ca, "criar_planejamento", { cliente_id: testClient.id, ano: 2027, mes: 2, configuracao: DEFAULT_PLAN_CONFIG });
    check(denied.isError, "perfil Cliente não cria planejamento pelo conector");
    const noAccess = await call(ca, "obter_contexto_cliente", { cliente_id: testClient.id });
    check(noAccess.isError, "perfil Cliente não lê cliente que não foi liberado para ele");

    const approved = await call(c, "aprovar_planejamento", { planejamento_id: planId });
    check(approved.text.includes("6 pautas"), "aprovar_planejamento envia para a produção");
    const audits = await prisma.auditLog.count({ where: { clientId: testClient.id, data: { path: ["origem"], equals: "claude" } } });
    check(audits >= 6, `ações do Claude registradas na auditoria (${audits})`);

    await prisma.apiToken.update({ where: { id: tokenRow.id }, data: { revokedAt: new Date() } });
    let revoked = false;
    try { await connect(t.token); } catch { revoked = true; }
    check(revoked, "token revogado deixa de funcionar");
    await getStorage().delete(dkey); await getStorage().delete(ikey);
    console.log("\nTudo certo.");
  } finally {
    await prisma.client.delete({ where: { id: testClient.id } });
    await prisma.user.delete({ where: { id: approver.id } });
    await prisma.apiToken.deleteMany({ where: { id: tokenRow.id } });
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message ?? e); process.exit(1); });
