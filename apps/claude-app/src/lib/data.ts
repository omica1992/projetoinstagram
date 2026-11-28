import type { Db } from "./platform";
import { dbErrorMessage } from "./platform";

const { useEffect, useState } = React;

export const now = () => new Date().toISOString();
export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

type Snap = { id: string; data(): Record<string, unknown> | undefined };
const toObj = <T>(d: Snap) => ({ id: d.id, ...(d.data() as object) }) as T;

export interface Live<T> { data: T; loading: boolean; stale: boolean; error: string | null }

/** Assina uma coleção (uma vez por caminho/filtro) com aviso de demora após 10 s. */
export function useCollection<T>(db: Db | null, path: string | null, where?: [string, string, unknown], orderBy?: [string, "asc" | "desc"]): Live<T[]> {
  const [state, setState] = useState<Live<T[]>>({ data: [], loading: Boolean(path), stale: false, error: null });
  const wKey = where ? JSON.stringify(where) : "";
  const oKey = orderBy ? orderBy.join(":") : "";
  useEffect(() => {
    if (!db || !path) { setState({ data: [], loading: false, stale: false, error: null }); return; }
    setState((s) => ({ ...s, loading: true }));
    let q = db.collection(path) as ReturnType<Db["collection"]> | ReturnType<ReturnType<Db["collection"]>["where"]>;
    if (where) q = q.where(where[0], where[1], where[2]);
    if (orderBy) q = q.orderBy(orderBy[0], orderBy[1]);
    const timer = setTimeout(() => setState((s) => (s.loading ? { ...s, stale: true } : s)), 10_000);
    const unsub = q.onSnapshot(
      (snap) => {
        if (!snap.metadata.fromCache) clearTimeout(timer);
        setState({ data: snap.docs.map((d) => toObj<T>(d)), loading: snap.metadata.fromCache && snap.empty, stale: false, error: null });
      },
      (e) => { clearTimeout(timer); setState((s) => ({ ...s, loading: false, error: dbErrorMessage(e) })); },
    );
    return () => { clearTimeout(timer); unsub(); };
  }, [db, path, wKey, oKey]);
  return state;
}

export function useDoc<T>(db: Db | null, path: string | null): Live<T | null> {
  const [state, setState] = useState<Live<T | null>>({ data: null, loading: Boolean(path), stale: false, error: null });
  useEffect(() => {
    if (!db || !path) { setState({ data: null, loading: false, stale: false, error: null }); return; }
    const timer = setTimeout(() => setState((s) => (s.loading ? { ...s, stale: true } : s)), 10_000);
    const unsub = db.doc(path).onSnapshot(
      (snap) => {
        if (!snap.metadata.fromCache) clearTimeout(timer);
        setState({ data: snap.exists ? toObj<T>(snap) : null, loading: false, stale: false, error: null });
      },
      (e) => { clearTimeout(timer); setState((s) => ({ ...s, loading: false, error: dbErrorMessage(e) })); },
    );
    return () => { clearTimeout(timer); unsub(); };
  }, [db, path]);
  return state;
}

/** Remove chaves undefined (o banco aceita só JSON). */
export function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Registro de auditoria (seção 15.3). Falha na auditoria nunca bloqueia a ação. */
export async function audit(db: Db | null, by: string | null, action: string, entity: string, summary: string, extra: { entityId?: string; clientId?: string; origem?: string } = {}) {
  if (!db) return;
  try {
    await db.collection("audit").add(clean({ at: now(), by, action, entity, summary, ...extra }));
  } catch {
    /* auditoria é melhor-esforço */
  }
}
