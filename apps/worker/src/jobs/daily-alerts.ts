import { prisma } from "@mibia/db";
import { computeAlerts, DEFAULT_ALERT_OPTIONS, loadClientSnapshots } from "@mibia/core";

/**
 * Rotina diária: recalcula alertas de todos os clientes ativos da agência.
 * Cria alertas novos, mantém os que continuam válidos e resolve os que deixaram de existir.
 */
export async function runDailyAlerts(agencyId: string, now = new Date()) {
  const snapshots = await loadClientSnapshots({ agencyId });
  const computed = snapshots.flatMap((s) => computeAlerts(s, { now, ...DEFAULT_ALERT_OPTIONS }));
  const open = await prisma.alert.findMany({ where: { agencyId, resolvedAt: null } });

  const key = (clientId: string | null, kind: string) => `${clientId}:${kind}`;
  const computedKeys = new Set(computed.map((a) => key(a.clientId, a.kind)));
  const openByKey = new Map(open.map((a) => [key(a.clientId, a.kind), a]));

  let created = 0;
  for (const a of computed) {
    const existing = openByKey.get(key(a.clientId, a.kind));
    if (existing) {
      await prisma.alert.update({
        where: { id: existing.id },
        data: { message: a.message, severity: a.severity, data: { contentIds: a.contentIds ?? [] } },
      });
    } else {
      await prisma.alert.create({
        data: { agencyId, clientId: a.clientId, kind: a.kind, severity: a.severity, message: a.message, data: { contentIds: a.contentIds ?? [] } },
      });
      created++;
    }
  }
  const toResolve = open.filter((a) => !computedKeys.has(key(a.clientId, a.kind)));
  if (toResolve.length) {
    await prisma.alert.updateMany({ where: { id: { in: toResolve.map((a) => a.id) } }, data: { resolvedAt: now } });
  }
  return { created, resolved: toResolve.length };
}
