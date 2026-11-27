export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
}

export const initialState: ActionState = {};

/** Converte exceções em mensagem amigável para o formulário. */
export function toErrorState(e: unknown): ActionState {
  if (e && typeof e === "object" && "issues" in e && Array.isArray((e as { issues: unknown[] }).issues)) {
    const first = (e as { issues: { message: string }[] }).issues[0];
    return { error: first?.message ?? "Dados inválidos." };
  }
  if (e instanceof Error) {
    if (e.name === "ForbiddenError" || e.name === "WorkflowError" || e.name === "BudgetExceededError") return { error: e.message };
    if (e.message.startsWith("Arquivo")) return { error: e.message };
    // Mensagens de regra de negócio das tarefas de IA (já em português e seguras para o usuário)
    if (/^(Planejamento|Pauta|Este planejamento|Aguarde|Escolha|Escreva|Só é possível|A IA|A resposta|O orçamento)/.test(e.message)) return { error: e.message };
    if (e.name === "AiRefusalError" || e.name === "AiDisabledError") return { error: e.message };
  }
  console.error(e);
  return { error: "Não foi possível concluir a ação. Tente novamente." };
}
