import { useApp } from "../app";
import { useCollection } from "./data";
import type { ClientKnowledge } from "./ai";
import type { ClientFile, Preference, Reference } from "./model";

/** Tudo que a IA precisa saber sobre um cliente (assinado ao vivo). */
export function useKnowledge(clientId: string | null): { knowledge: ClientKnowledge | null; loading: boolean; files: ClientFile[]; references: Reference[]; preferences: Preference[] } {
  const { p, clients, contents } = useApp();
  const base = clientId ? `clients/${clientId}` : null;
  const files = useCollection<ClientFile>(p.db, base && `${base}/files`, undefined, ["createdAt", "desc"]);
  const references = useCollection<Reference>(p.db, base && `${base}/references`, undefined, ["createdAt", "desc"]);
  const preferences = useCollection<Preference>(p.db, base && `${base}/preferences`);
  const client = clients.data.find((c) => c.id === clientId) ?? null;
  const knowledge = client
    ? { client, files: files.data, references: references.data, preferences: preferences.data, history: contents.data.filter((c) => c.clientId === clientId) }
    : null;
  return { knowledge, loading: files.loading || references.loading || preferences.loading, files: files.data, references: references.data, preferences: preferences.data };
}

/** Leitura pontual (sem assinatura) do contexto completo de um cliente — usada em ações e lotes. */
export async function loadKnowledge(db: NonNullable<import("./platform").Platform["db"]>, client: import("./model").Client, allContents: import("./model").Content[]): Promise<ClientKnowledge> {
  const base = `clients/${client.id}`;
  const [files, references, preferences, memory] = await Promise.all([
    db.collection(`${base}/files`).get(),
    db.collection(`${base}/references`).get(),
    db.collection(`${base}/preferences`).get(),
    db.doc("settings/memory").get().catch(() => null),
  ]);
  const rows = <T,>(s: { docs: { id: string; data(): Record<string, unknown> | undefined }[] }) => s.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
  return {
    client,
    files: rows<ClientFile>(files),
    references: rows<Reference>(references),
    preferences: rows<Preference>(preferences),
    history: allContents.filter((c) => c.clientId === client.id),
    agencyLessons: ((memory?.data() as { lessons?: import("./audit").AgencyLesson[] } | undefined)?.lessons ?? []),
  };
}
