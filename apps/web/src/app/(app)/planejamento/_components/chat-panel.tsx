"use client";

import { useEffect, useRef } from "react";
import { Send } from "lucide-react";
import { planChatAction } from "../actions";
import { useServerForm } from "@/components/use-server-form";

const SUGGESTIONS = [
  "Gere mais ideias para o mês",
  "Transforme um feed em carrossel",
  "Crie uma abordagem mais comercial",
  "Distribua melhor os conteúdos no funil",
  "Sugira conteúdos com potencial de compartilhamento",
];

export function ChatPanel({ planId, messages, disabled }: { planId: string; messages: { id: string; role: string; text: string }[]; disabled: boolean }) {
  const { state, pending, onSubmit, formRef } = useServerForm(planChatAction.bind(null, planId), { resetOnSuccess: true });
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages.length, pending]);
  return (
    <div className="card flex h-[32rem] flex-col">
      <div className="border-b border-slate-100 px-4 py-3">
        <p className="font-semibold">Chat do planejamento</p>
        <p className="text-xs text-slate-500">Peça alterações; a IA mexe só no que foi pedido.</p>
      </div>
      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        {messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-slate-500">Exemplos:</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" disabled={disabled} onClick={() => { const i = formRef.current?.elements.namedItem("message") as HTMLTextAreaElement | null; if (i) i.value = s; }} className="block w-full rounded border border-slate-200 px-2 py-1.5 text-left text-xs text-slate-600 hover:border-brand-500">{s}</button>
            ))}
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "user" ? "ml-6 rounded-lg bg-brand-600 px-3 py-2 text-white" : "mr-6 whitespace-pre-line rounded-lg bg-slate-100 px-3 py-2 text-slate-800"}>{m.text}</div>
        ))}
        {pending && <div className="mr-6 rounded-lg bg-slate-100 px-3 py-2 text-slate-500">Pensando…</div>}
        {state.error && <div className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{state.error}</div>}
      </div>
      <form ref={formRef} onSubmit={onSubmit} className="flex gap-2 border-t border-slate-100 p-3">
        <textarea name="message" rows={2} required disabled={disabled || pending} placeholder={disabled ? "Disponível com o planejamento em revisão" : "Ex.: troque a pauta do dia 10 por algo sobre o Natal"} className="input resize-none"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" disabled={disabled || pending} className="btn-primary px-3" aria-label="Enviar"><Send className="h-4 w-4" /></button>
      </form>
    </div>
  );
}
