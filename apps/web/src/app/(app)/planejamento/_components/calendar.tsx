import Link from "next/link";
import { FORMAT_LABELS, FUNNEL_LABELS, OBJECTIVE_LABELS, WEEKDAY_LABELS, daysInMonth } from "@mibia/core/planning";
import { cn } from "@/lib/utils";
import { FORMAT_STYLE } from "./labels";

export interface CalItem { id: string; title: string; date: string; format: string; funnelStage: string | null; status: string; theme: string | null; objective: string | null }
export interface CalEvent { id: string; date: string; title: string; kind: string }

function Chip({ item, href }: { item: CalItem; href: string }) {
  return (
    <Link href={href} className={cn("block truncate rounded px-1.5 py-0.5 text-[11px] font-medium hover:ring-2 hover:ring-brand-500", FORMAT_STYLE[item.format])} title={item.title}>
      {FORMAT_LABELS[item.format as keyof typeof FORMAT_LABELS]} · {item.title}
    </Link>
  );
}

export function MonthCalendar({ year, month, items, events, itemHref, weekFilter }: {
  year: number; month: number; items: CalItem[]; events: CalEvent[]; itemHref: (id: string) => string; weekFilter?: number;
}) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const total = daysInMonth(year, month);
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const shown = weekFilter ? weeks.filter((_, i) => i + 1 === weekFilter) : weeks;
  const iso = (d: number) => `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  return (
    <div className="card overflow-hidden">
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-medium text-slate-500">
        {WEEKDAY_LABELS.map((d) => <div key={d} className="py-2">{d}</div>)}
      </div>
      {shown.map((week, wi) => (
        <div key={wi} className="grid grid-cols-7 divide-x divide-slate-100 border-b border-slate-100 last:border-0">
          {week.map((day, di) => {
            const dayItems = day ? items.filter((i) => i.date === iso(day)) : [];
            const dayEvents = day ? events.filter((e) => e.date === iso(day)) : [];
            return (
              <div key={di} className={cn("space-y-1 p-1.5", weekFilter ? "min-h-48" : "min-h-24", !day && "bg-slate-50/60")}>
                {day && <p className="text-xs font-medium text-slate-400">{day}</p>}
                {dayEvents.map((e) => <p key={e.id} className="truncate rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800" title={e.title}>★ {e.title}</p>)}
                {dayItems.map((i) => <Chip key={i.id} item={i} href={itemHref(i.id)} />)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function ListView({ items, itemHref }: { items: CalItem[]; itemHref: (id: string) => string }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr><th className="px-3 py-2">Data</th><th className="px-3 py-2">Pauta</th><th className="px-3 py-2">Formato</th><th className="px-3 py-2">Funil</th><th className="px-3 py-2">Objetivo</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((i) => (
            <tr key={i.id} className="hover:bg-slate-50">
              <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">{i.date.split("-").reverse().slice(0, 2).join("/")}</td>
              <td className="px-3 py-2"><Link href={itemHref(i.id)} className="font-medium hover:text-brand-700">{i.title}</Link>{i.theme && <p className="text-xs text-slate-500">{i.theme}</p>}</td>
              <td className="px-3 py-2"><span className={cn("rounded px-1.5 py-0.5 text-xs", FORMAT_STYLE[i.format])}>{FORMAT_LABELS[i.format as keyof typeof FORMAT_LABELS]}</span></td>
              <td className="px-3 py-2 text-slate-600">{i.funnelStage ? FUNNEL_LABELS[i.funnelStage as keyof typeof FUNNEL_LABELS] : "—"}</td>
              <td className="px-3 py-2 text-slate-600">{i.objective ? OBJECTIVE_LABELS[i.objective as keyof typeof OBJECTIVE_LABELS] ?? i.objective : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
