"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { createTokenAction, type TokenState } from "./actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex gap-2">
        <code className="block flex-1 overflow-x-auto whitespace-pre rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs">{value}</code>
        <button type="button" className="btn-secondary px-3" onClick={() => { void navigator.clipboard.writeText(value); setCopied(true); }} aria-label={`Copiar ${label}`}>
          <Copy className="h-4 w-4" /> {copied ? "Copiado" : "Copiar"}
        </button>
      </div>
    </div>
  );
}

export function TokenForm() {
  const { state, pending, onSubmit, formRef } = useServerForm<TokenState>(createTokenAction, { resetOnSuccess: true });
  const desktopConfig = state.url
    ? JSON.stringify({ mcpServers: { "mibia-marketing": { command: "npx", args: ["-y", "mcp-remote", state.url] } } }, null, 2)
    : "";
  return (
    <div className="space-y-4">
      <form ref={formRef} onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-60 flex-1">
          <label className="label" htmlFor="tk-name">Nome do token</label>
          <input id="tk-name" name="name" required className="input" placeholder="Ex.: Claude do meu notebook" />
        </div>
        <SubmitButton pending={pending} pendingText="Gerando…">Gerar token</SubmitButton>
      </form>
      {state.error && <FormMessage state={state} />}
      {state.url && (
        <div className="space-y-4 rounded-md border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-900">Copie agora: por segurança, este endereço não será mostrado de novo. Quem tiver o endereço age no sistema com as suas permissões.</p>
          <CopyBox label="Endereço do conector (claude.ai → Configurações → Conectores → Adicionar conector personalizado)" value={state.url} />
          <CopyBox label="Ou, no Claude Desktop, em claude_desktop_config.json" value={desktopConfig} />
        </div>
      )}
    </div>
  );
}
