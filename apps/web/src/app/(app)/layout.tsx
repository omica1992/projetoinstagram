import { LogOut } from "lucide-react";
import { can, ROLE_LABELS } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { NAV_ITEMS } from "@/components/nav";
import { Sidebar } from "@/components/sidebar";
import { logoutAction } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const items = NAV_ITEMS.filter((i) => can(user.role, i.permission)).map(({ href, label, icon, phase }) => ({ href, label, icon, phase }));

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-600 font-bold text-white">M</div>
          <div>
            <p className="text-sm font-semibold leading-tight">Marketing IA</p>
            <p className="text-xs text-slate-500">{user.agencyName}</p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto"><Sidebar items={items} /></div>
        <div className="border-t border-slate-100 p-4">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-slate-500">{ROLE_LABELS[user.role]}</p>
          <form action={logoutAction} className="mt-2">
            <button className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"><LogOut className="h-3.5 w-3.5" /> Sair</button>
          </form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {/* Menu compacto para telas pequenas */}
        <div className="border-b border-slate-200 bg-white md:hidden">
          <div className="flex items-center justify-between px-4 pt-3">
            <p className="text-sm font-semibold">Marketing IA</p>
            <form action={logoutAction}><button className="flex items-center gap-1 text-xs text-slate-500"><LogOut className="h-3.5 w-3.5" /> Sair</button></form>
          </div>
          <div className="overflow-x-auto"><Sidebar items={items} horizontal /></div>
        </div>
        <main className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
