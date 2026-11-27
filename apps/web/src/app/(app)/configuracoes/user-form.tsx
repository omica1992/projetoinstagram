"use client";

import { useState } from "react";
import { createUserAction } from "./actions";
import { useServerForm } from "@/components/use-server-form";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";

export function UserForm({ roles, clients }: { roles: { value: string; label: string }[]; clients: { id: string; name: string }[] }) {
  const { state, pending, onSubmit, formRef } = useServerForm(createUserAction, { resetOnSuccess: true });
  const [role, setRole] = useState("SOCIAL_MEDIA");
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4">
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="u-name">Nome</label><input id="u-name" name="name" required className="input" /></div>
        <div><label className="label" htmlFor="u-email">E-mail</label><input id="u-email" name="email" type="email" required className="input" /></div>
        <div><label className="label" htmlFor="u-password">Senha inicial</label><input id="u-password" name="password" type="password" minLength={8} required className="input" /></div>
        <div>
          <label className="label" htmlFor="u-role">Perfil</label>
          <select id="u-role" name="role" value={role} onChange={(e) => setRole(e.target.value)} className="input">
            {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
      </div>
      {clients.length > 0 && (
        <div>
          <p className="label">Clientes liberados {role === "CLIENT_APPROVER" ? "(obrigatório)" : "(opcional — vazio = todos)"}</p>
          <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-slate-200 p-3 sm:grid-cols-2">
            {clients.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="clientIds" value={c.id} /> {c.name}</label>
            ))}
          </div>
        </div>
      )}
      <SubmitButton pending={pending} pendingText="Criando…">Criar usuário</SubmitButton>
    </form>
  );
}
