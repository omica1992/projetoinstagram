"use client";

import { createFolderAction } from "@/app/(app)/clientes/library-actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

export function FolderForm({ clientId }: { clientId: string }) {
  const { state, pending, onSubmit, formRef } = useServerForm(createFolderAction.bind(null, clientId), { resetOnSuccess: true });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
      <div className="flex gap-2">
        <input name="name" required placeholder="Nova pasta" aria-label="Nome da pasta" className="input" />
        <SubmitButton pending={pending} variant="secondary" pendingText="…">Criar</SubmitButton>
      </div>
      {state.error && <FormMessage state={state} />}
    </form>
  );
}
