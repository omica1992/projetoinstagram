/**
 * Servidor MCP (Streamable HTTP, sem estado) — conecta o Claude à plataforma.
 *
 * Endereços aceitos:
 *   POST /mcp            com cabeçalho  Authorization: Bearer <token>   (Claude Desktop, Claude Code)
 *   POST /mcp/<token>    token no caminho                               (conector personalizado do claude.ai)
 * O token é pessoal (gerado em Configurações → Conector do Claude) e carrega as permissões do usuário.
 */
import express, { type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { prisma } from "@mibia/db";
import { actorFromToken } from "./auth";
import { registerTools, SERVER_INSTRUCTIONS } from "./tools";

const app = express();
app.use(express.json({ limit: "4mb" }));

// Limite simples por token: 120 chamadas por minuto
const hits = new Map<string, { count: number; reset: number }>();
function rateLimited(key: string) {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { count: 1, reset: now + 60_000 });
    return false;
  }
  return ++h.count > 120;
}

function jsonRpcError(res: Response, status: number, message: string) {
  res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

async function handle(req: Request, res: Response, token: string | undefined) {
  const actor = await actorFromToken(token);
  if (!actor) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="mibia"');
    return jsonRpcError(res, 401, "Token inválido ou revogado. Gere um novo em Configurações → Conector do Claude.");
  }
  if (rateLimited(actor.userId)) return jsonRpcError(res, 429, "Muitas chamadas seguidas. Aguarde um minuto.");

  const server = new McpServer({ name: "mibia-marketing", version: "0.1.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerTools(server, actor);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("[mcp] erro:", e);
    if (!res.headersSent) jsonRpcError(res, 500, "Erro interno.");
  }
}

const bearer = (req: Request) => req.headers.authorization?.replace(/^Bearer\s+/i, "");
app.post("/mcp", (req, res) => handle(req, res, bearer(req)));
app.post("/mcp/:token", (req, res) => handle(req, res, req.params.token));
// Modo sem estado: não há stream GET nem encerramento de sessão
for (const path of ["/mcp", "/mcp/:token"]) {
  app.get(path, (_req, res) => jsonRpcError(res, 405, "Método não permitido."));
  app.delete(path, (_req, res) => jsonRpcError(res, 405, "Método não permitido."));
}
app.get("/", (_req, res) => res.json({ ok: true, servico: "Conector MCP — Mibia Marketing" }));

const port = Number(process.env.MCP_PORT ?? 3001);
const httpServer = app.listen(port, () => console.log(`[mcp] ouvindo em http://localhost:${port}/mcp`));

async function shutdown() {
  httpServer.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
