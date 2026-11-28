import { ICONS } from "../lib/icons";

/** Ícone de traço (mesma família dos ícones do menu lateral). */
export function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name]?.svg ?? "" }} />;
}
