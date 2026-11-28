const { useEffect, useState, useRef } = React;

export function cx(...xs: (string | false | null | undefined)[]) {
  return xs.filter(Boolean).join(" ");
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean; small?: boolean };
export function Button({ variant = "secondary", busy, small, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button {...rest} disabled={disabled || busy} className={cx("btn", `btn-${variant}`, small && "btn-sm", className)}>
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function Card({ title, sub, actions, children, className }: { title?: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("card", className)}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {sub && <p className="muted small">{sub}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "good" | "warn" | "bad" | "info"; children: React.ReactNode }) {
  return <span className={cx("badge", `badge-${tone}`)}>{children}</span>;
}

export function Field({ label, hint, id, children }: { label: string; hint?: string; id: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children && <p className="muted">{children}</p>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

export function Loading({ stale, label = "Carregando…" }: { stale?: boolean; label?: string }) {
  return <p className="muted loading">{stale ? "Os dados estão demorando para chegar. Verifique a conexão; a página continua tentando." : label}</p>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "bad" | "good" | "warn"; children: React.ReactNode }) {
  return <div className={cx("notice", `notice-${tone}`)} role={tone === "bad" ? "alert" : "status"}>{children}</div>;
}

/**
 * Janela sobre a página. Clicar fora NÃO fecha (evita perder o que foi digitado).
 * Com `dirty`, fechar (✕ ou Esc) pergunta antes de descartar as alterações.
 */
export function Modal({ title, onClose, children, wide, dirty }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; dirty?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const tryClose = () => { if (dirtyRef.current) setAsking(true); else onClose(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && dirtyRef.current) return; // Esc dentro de um campo não fecha
      tryClose();
    };
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop">
      <div className={cx("modal", wide && "modal-wide")} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header className="modal-head">
          <h2>{title}</h2>
          {dirty && <span className="unsaved-dot" title="Há alterações não salvas">Não salvo</span>}
          <button className="icon-btn" onClick={tryClose} aria-label="Fechar">✕</button>
        </header>
        {asking && (
          <div className="modal-ask" role="alertdialog" aria-label="Alterações não salvas">
            <span className="small"><strong>Há alterações não salvas.</strong> Fechar mesmo assim e perder o que foi editado?</span>
            <Button small variant="danger" onClick={() => { setAsking(false); onClose(); }}>Descartar e fechar</Button>
            <Button small variant="primary" onClick={() => setAsking(false)}>Continuar editando</Button>
          </div>
        )}
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/** Confirmação dentro da página (o visualizador bloqueia confirm()). */
export function ConfirmButton({ label, question, confirmLabel = "Confirmar", onConfirm, variant = "secondary", small }: {
  label: React.ReactNode; question: string; confirmLabel?: string; onConfirm: () => Promise<void> | void; variant?: BtnProps["variant"]; small?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <Button variant={variant} small={small} onClick={() => setAsking(true)}>{label}</Button>;
  return (
    <span className="confirm">
      <span className="small">{question}</span>
      <Button small variant={variant === "danger" ? "danger" : "primary"} busy={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); setAsking(false); } }}>{confirmLabel}</Button>
      <Button small variant="ghost" onClick={() => setAsking(false)}>Cancelar</Button>
    </span>
  );
}

// ───── Avisos rápidos ─────
type Toast = { id: number; text: string; tone: "good" | "bad" | "info" };
let pushToast: (t: Omit<Toast, "id">) => void = () => {};
export const toast = {
  ok: (text: string) => pushToast({ text, tone: "good" }),
  err: (text: string) => pushToast({ text, tone: "bad" }),
  info: (text: string) => pushToast({ text, tone: "info" }),
};
export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    let n = 0;
    pushToast = (t) => {
      const id = ++n;
      setItems((xs) => [...xs, { ...t, id }].slice(-3)); // no máximo 3 avisos na tela
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), t.tone === "bad" ? 7000 : 3500);
    };
  }, []);
  return (
    <div className="toaster" aria-live="polite">
      {items.map((t) => <div key={t.id} className={cx("toast", `toast-${t.tone}`)}>{t.text}</div>)}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} className={cx("tab", value === t.value && "tab-on")} onClick={() => onChange(t.value)}>
          {t.label}{t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  const d = iso.length === 10 ? new Date(iso + "T12:00:00") : new Date(iso);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: iso.length === 10 ? undefined : "2-digit" });
}
export function fmtDateTime(iso?: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
