"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3, CalendarDays, Clapperboard, KanbanSquare, LayoutDashboard, Plug, Send, Settings, Sparkles, TrendingUp, Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Users, CalendarDays, KanbanSquare, Clapperboard, TrendingUp, Send, BarChart3, Sparkles, Plug, Settings,
};

export function Sidebar({ items, horizontal = false }: { items: { href: string; label: string; icon: string; phase: number }[]; horizontal?: boolean }) {
  const pathname = usePathname();
  return (
    <nav className={cn("flex gap-0.5 p-3", horizontal ? "flex-row" : "flex-col")}>
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex items-center gap-3 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium",
              active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="flex-1">{item.label}</span>
            {item.phase > 1 && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">F{item.phase}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
