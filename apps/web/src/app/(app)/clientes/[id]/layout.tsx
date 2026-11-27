import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { ClientTabs } from "./tabs";

export default async function ClientLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  return (
    <>
      <div className="mb-4">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Cliente</p>
        <h1 className="text-2xl font-semibold tracking-tight">{client.name}</h1>
        {client.segment && <p className="text-sm text-slate-500">{client.segment}</p>}
      </div>
      <ClientTabs clientId={client.id} />
      <div className="mt-6">{children}</div>
    </>
  );
}
