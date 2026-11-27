"use client";

import { useState } from "react";
import { createReferenceAction } from "../../library-actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";
import { REFERENCE_TYPE_LABELS } from "./labels";


export function ReferenceForm({ clientId }: { clientId: string }) {
  const { state, pending, onSubmit, formRef } = useServerForm(createReferenceAction.bind(null, clientId), { resetOnSuccess: true });
  const [type, setType] = useState("POST_LINK");
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4">
      <FormMessage state={state} />
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="ref-type">Tipo</label>
          <select id="ref-type" name="type" value={type} onChange={(e) => setType(e.target.value)} className="input">
            {Object.entries(REFERENCE_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div><label className="label" htmlFor="ref-title">Título</label><input id="ref-title" name="title" required className="input" placeholder="Ex.: Carrossel educativo da marca X" /></div>
        <div className="md:col-span-2"><label className="label" htmlFor="ref-url">Link</label><input id="ref-url" name="url" type="url" className="input" placeholder="https://instagram.com/p/…" /></div>
        {(type === "IMAGE" || type === "VIDEO" || type === "DESIGN" || type === "CAMPAIGN") && (
          <div className="md:col-span-2">
            <label className="label" htmlFor="ref-file">Arquivo (imagem, vídeo ou PDF)</label>
            <input id="ref-file" name="file" type="file" accept="image/*,video/mp4,video/quicktime,video/webm,application/pdf" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700" />
          </div>
        )}
        {(type === "COPY" || type === "CAMPAIGN") && (
          <div className="md:col-span-2"><label className="label" htmlFor="ref-content">Texto da referência</label><textarea id="ref-content" name="content" rows={4} className="input" /></div>
        )}
        <div><label className="label" htmlFor="ref-theme">Tema</label><input id="ref-theme" name="theme" className="input" /></div>
        <div><label className="label" htmlFor="ref-format">Formato</label><input id="ref-format" name="format" className="input" placeholder="Carrossel, reels, stories…" /></div>
        <div><label className="label" htmlFor="ref-style">Estilo</label><input id="ref-style" name="style" className="input" placeholder="Minimalista, bem-humorado…" /></div>
        <div><label className="label" htmlFor="ref-notes">Observações</label><input id="ref-notes" name="notes" className="input" placeholder="O que aproveitar desta referência" /></div>
      </div>
      <SubmitButton pending={pending}>Salvar referência</SubmitButton>
    </form>
  );
}
