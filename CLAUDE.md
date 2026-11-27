# Instruções para o projeto

Plataforma de marketing com IA da Mibia Digital (monorepo pnpm). Interface e textos em português do Brasil.

## Regras que não podem ser quebradas
- Toda consulta a dados de cliente passa por `clientScope`/`assertClientAccess` (`packages/core/src/scope.ts`). O `clientId` usado pela IA vem do contexto da sessão, nunca do texto gerado pelo modelo.
- Toda ação passa por `assertCan(role, permission)` (`packages/core/src/permissions.ts`).
- Conteúdo aprovado editado volta para `VALIDATION` (`statusAfterEdit`). Publicação exige aprovação humana.
- Ações relevantes geram `AuditLog`; chamadas de IA passam por `runStructuredTask` (registra `AiRun`, Skills, custo, orçamento).
- Nova Skill = novo arquivo em `packages/ai/skills/` + seed (ou cadastro pela interface); não colocar instruções de Skill no código.
- Formulários client-side usam `useServerForm` (não `<form action>`), para não perder o que foi digitado em caso de erro.

## Comandos
- `pnpm test` (unitários) · `pnpm smoke` (integração, requer banco com seed) · `pnpm typecheck`
- `pnpm db:migrate` após mudar `packages/db/prisma/schema.prisma`
- Modelos Claude: Opus 5.5 (planejamento/análise), Sonnet 5.5 (produção), Haiku 5.5 (classificação). Preços em `packages/core/src/pricing.ts`.
