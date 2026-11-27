"use client";

import { uploadDocumentAction } from "../../actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";

export function UploadForm({ clientId }: { clientId: string }) {
  const { state, pending, onSubmit, formRef } = useServerForm(uploadDocumentAction.bind(null, clientId), { resetOnSuccess: true });
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3">
      <FormMessage state={state} />
      <input type="file" name="files" multiple required accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-100" />
      <SubmitButton pending={pending} pendingText="Enviando…">Enviar</SubmitButton>
    </form>
  );
}
