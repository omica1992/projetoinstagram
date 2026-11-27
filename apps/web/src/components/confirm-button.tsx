"use client";

/** Botão de envio que pede confirmação antes de ações destrutivas. */
export function ConfirmButton({ message, className, children, label }: { message: string; className?: string; children: React.ReactNode; label?: string }) {
  return (
    <button type="submit" aria-label={label} className={className} onClick={(e) => { if (!window.confirm(message)) e.preventDefault(); }}>
      {children}
    </button>
  );
}
