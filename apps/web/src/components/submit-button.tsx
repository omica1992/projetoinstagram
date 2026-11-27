"use client";

import { cn } from "@/lib/utils";

export function SubmitButton({ children, pending, pendingText = "Salvando…", className, variant = "primary" }: {
  children: React.ReactNode; pending: boolean; pendingText?: string; className?: string; variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <button type="submit" disabled={pending} className={cn(`btn-${variant}`, className)}>
      {pending ? pendingText : children}
    </button>
  );
}
