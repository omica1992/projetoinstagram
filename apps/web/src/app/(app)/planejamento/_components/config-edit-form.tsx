"use client";

import type { PlanConfig } from "@mibia/core/planning";
import { updateConfigAction } from "../actions";
import { FormMessage } from "@/components/form-message";
import { SubmitButton } from "@/components/submit-button";
import { useServerForm } from "@/components/use-server-form";
import { ConfigFields } from "./config-fields";

export function ConfigEditForm({ planId, defaults }: { planId: string; defaults: PlanConfig }) {
  const { state, pending, onSubmit } = useServerForm(updateConfigAction.bind(null, planId));
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <ConfigFields defaults={defaults} />
      <FormMessage state={state} />
      <SubmitButton pending={pending}>Salvar configuração</SubmitButton>
    </form>
  );
}
