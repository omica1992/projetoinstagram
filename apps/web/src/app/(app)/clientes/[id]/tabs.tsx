"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "", label: "Visão geral" },
  { href: "/conhecimento", label: "Base de conhecimento" },
  { href: "/identidade", label: "Identidade visual" },
  { href: "/imagens", label: "Banco de imagens" },
  { href: "/referencias", label: "Referências" },
  { href: "/documentos", label: "Documentos" },
];

export function ClientTabs({ clientId }: { clientId: string }) {
  const pathname = usePathname();
  const base = `/clientes/${clientId}`;
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {TABS.map((t) => {
        const href = base + t.href;
        const active = t.href === "" ? pathname === base : pathname.startsWith(href);
        return (
          <Link key={t.label} href={href} className={cn("whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium", active ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
