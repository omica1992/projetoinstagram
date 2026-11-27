import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { NewClientForm } from "./new-client-form";

export const metadata = { title: "Novo cliente" };

export default async function NewClientPage() {
  await requireUser("client.write");
  return (
    <>
      <PageHeader title="Novo cliente" description="Comece pelo básico. Depois você preenche a base de conhecimento completa." />
      <div className="card max-w-xl p-6"><NewClientForm /></div>
    </>
  );
}
