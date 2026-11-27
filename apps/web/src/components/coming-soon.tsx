import { PageHeader } from "./ui";

export function ComingSoon({ title, phase, description, items }: { title: string; phase: string; description: string; items: string[] }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="card p-6">
        <p className="text-sm font-medium text-brand-700">Previsto para: {phase}</p>
        <ul className="mt-3 list-inside list-disc space-y-1 text-sm text-slate-600">{items.map((i) => <li key={i}>{i}</li>)}</ul>
        <p className="mt-4 text-xs text-slate-500">O modelo de dados deste módulo já existe; a interface e a automação entram na fase indicada.</p>
      </div>
    </>
  );
}
