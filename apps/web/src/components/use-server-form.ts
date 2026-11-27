"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import { initialState, type ActionState } from "@/lib/action-state";

/**
 * Envia um formulário para uma server action SEM limpar os campos
 * (formulários com `action={...}` no React 19 são resetados após o envio, inclusive em erro).
 * `resetOnSuccess` limpa o formulário apenas quando a ação dá certo (ex.: upload).
 */
export function useServerForm<S extends ActionState = ActionState>(
  fn: (prev: S, formData: FormData) => Promise<S>,
  opts: { resetOnSuccess?: boolean } = {},
) {
  const [state, dispatch, pending] = useActionState<S, FormData>(fn as (prev: Awaited<S>, fd: FormData) => Promise<S>, initialState as Awaited<S>);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (opts.resetOnSuccess && state.ok) formRef.current?.reset();
  }, [state, opts.resetOnSuccess]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => dispatch(formData));
  };

  return { state, pending, onSubmit, formRef };
}
