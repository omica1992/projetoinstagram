# Marketing IA — Mibia Digital

Central de marketing inteligente para administrar a operação de vários clientes, com o Claude (Anthropic) como agente central.
Avaliação técnica completa: https://claude.ai/artifact/CxNb16z4J84UKKpGjJpHfx

## Status

| Fase | Entrega | Situação |
| --- | --- | --- |
| 1 · Sprint 0 | Estrutura, modelo de dados completo, login com 7 perfis, clientes, base de conhecimento, identidade visual (cores e fontes), documentos, 15 Skills versionadas, Dashboard com alertas reais, consumo de IA, rotina diária de alertas | ✅ |
| 1 · etapa 2 | Biblioteca visual (logos, elementos, templates, fontes, designs aprovados/rejeitados), banco de imagens com pastas, busca, favoritas e tags por IA (Vision, em segundo plano), banco de referências, storage local ou S3/R2 | ✅ |
| 1 · etapa 3 | Planejamento mensal com subagentes (estratégia, datas, concorrentes, conteúdo, revisão), calendário mês/semana/lista, edição e regeneração por campo, chat do planejamento, aprovação → produção, leitura de PDF/DOCX pela IA, edição/teste/publicação de Skills | ✅ |
| 1 · etapa 4 | Kanban, geração de copies/roteiros em lote, aprovação e feedback, chat geral com ferramentas | próxima |
| 2 – 4 | Designs editáveis, vídeo, tendências, concorrentes, agendamento, métricas | |

## Estrutura

```
apps/
  web/        Next.js 15 (App Router) — interface e server actions
  worker/     BullMQ — rotinas agendadas e jobs assíncronos
  mcp/        Conector MCP — o Claude (claude.ai / Desktop) trabalha dentro da plataforma
packages/
  db/         Prisma + PostgreSQL — schema de todas as fases
  core/       Regras de negócio: permissões, isolamento por cliente, fluxo do Kanban, alertas, preços
  ai/         Skills (Markdown), montador de contexto do cliente, execução de tarefas no Claude, análise de imagens
  storage/    Arquivos dos clientes: disco local ou S3/Cloudflare R2
    skills/   As 15 Skills iniciais (seção 12.3 da especificação)
scripts/      seed e testes de integração
```

## Como rodar localmente

Requisitos: Node 22, pnpm 10, PostgreSQL 16 e Redis 7 (ou `docker compose up -d`).

```bash
cp .env.example .env
```

```bash
pnpm install
```

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

```bash
pnpm dev
```

Acesse http://localhost:3000 com `admin@mibia.local` / `mibia123` (troque a senha em produção definindo `SEED_ADMIN_PASSWORD` antes do seed).

Em outro terminal, o worker (rotinas agendadas e tarefas de IA em segundo plano, como as tags das imagens):

```bash
pnpm dev:worker
```

## Conector do Claude (modo padrão)

A IA da plataforma roda **no Claude da própria agência** (claude.ai ou Claude Desktop), pela assinatura — sem custo de API.
O app `apps/mcp` é um servidor MCP com 21 ferramentas (ler contexto do cliente, carregar Skills, criar e salvar planejamentos,
editar pautas, ler documentos, analisar imagens, registrar preferências, painel da operação). Cada usuário gera seu token em
**Conector do Claude**; o Claude age com as permissões desse usuário, e tudo vai para a auditoria.

```bash
pnpm dev:mcp
```

Para usar no claude.ai, a plataforma precisa estar publicada num endereço **HTTPS** e `MCP_PUBLIC_URL` deve apontar para ele.

## IA interna (opcional)

`AI_MODE="off"` (padrão) deixa a IA interna desligada e orienta a pedir ao Claude. Com `AI_MODE="api"` e `ANTHROPIC_API_KEY`,
a própria plataforma chama a Claude API (gerar planejamento com um clique, tags automáticas de imagens, leitura automática de documentos),
com custo por uso. `AI_MODE="mock"` é usado nos testes.

## IA (modo api)

A chave da Claude API vai na variável de ambiente `ANTHROPIC_API_KEY` (nunca no código). Na nuvem do Claude Code, ela é cadastrada nas configurações do ambiente **projetoinstagram**.

Sem `ANTHROPIC_API_KEY` (ou com `AI_MOCK=true`), a IA roda em **modo simulado**: as execuções são registradas, mas nada é enviado ao Claude e não há custo.
Com a chave configurada e `AI_MOCK=false`, as tarefas usam a Claude API com structured outputs, cache de prompt e o modelo definido por tarefa (Configurações → Modelo padrão por tarefa).

## Armazenamento

Por padrão os arquivos ficam em `./storage`. Para S3 ou Cloudflare R2, defina `STORAGE_DRIVER="s3"` e as variáveis `S3_*` do `.env.example`.

## Testes

```bash
pnpm test
```

```bash
pnpm smoke
```

`pnpm smoke:mcp` testa o conector com o cliente oficial do protocolo MCP (requer `pnpm dev:mcp` rodando).

`pnpm smoke:plan` testa o fluxo do planejamento (geração com subagentes, regeneração, chat, aprovação, leitura de documentos).

`pnpm test` roda os testes unitários (permissões, isolamento, fluxo, alertas, custos, Skills). `pnpm smoke` roda a integração com o banco (contexto do cliente, execução de IA simulada, orçamento, rotina de alertas).
