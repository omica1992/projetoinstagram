import { prisma, type Prisma } from "@mibia/db";
import type { ClientSnapshot } from "./alerts";

/**
 * Carrega o retrato de dados usado pelo motor de alertas e pelos indicadores do Dashboard.
 * `where` já deve vir com o escopo do ator (clientScope) ou da agência (rotinas do worker).
 */
export async function loadClientSnapshots(where: Prisma.ClientWhereInput): Promise<ClientSnapshot[]> {
  const since = new Date();
  since.setMonth(since.getMonth() - 2);

  const clients = await prisma.client.findMany({
    where: { ...where, status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      contractedPostsPerMonth: true,
      plans: {
        select: { year: true, month: true, status: true, _count: { select: { contents: true } } },
      },
      contents: {
        where: { OR: [{ plannedDate: { gte: since } }, { plannedDate: null }], status: { not: "ARCHIVED" } },
        select: {
          id: true,
          title: true,
          status: true,
          plannedDate: true,
          scheduledPosts: { select: { status: true, publishedAt: true } },
        },
      },
    },
  });

  return clients.map((c) => {
    const publishedDates = c.contents
      .flatMap((ct) => ct.scheduledPosts)
      .filter((p) => p.status === "PUBLISHED" && p.publishedAt)
      .map((p) => p.publishedAt!.getTime());
    return {
      clientId: c.id,
      clientName: c.name,
      contractedPostsPerMonth: c.contractedPostsPerMonth,
      lastPublishedAt: publishedDates.length ? new Date(Math.max(...publishedDates)) : null,
      contents: c.contents.map((ct) => ({
        id: ct.id,
        title: ct.title,
        status: ct.status,
        plannedDate: ct.plannedDate,
        scheduled: ct.scheduledPosts.some((p) => ["SCHEDULED", "PUBLISHING", "PUBLISHED"].includes(p.status)),
      })),
      plans: c.plans.map((p) => ({ year: p.year, month: p.month, status: p.status, contentCount: p._count.contents })),
    };
  });
}

export interface DashboardIndicators {
  activeClients: number;
  plannedThisMonth: number;
  awaitingCreation: number;
  inProduction: number;
  awaitingApproval: number;
  approvedNotScheduled: number;
  scheduled: number;
  published: number;
  late: number;
}

/** Indicadores da seção 3.1, calculados a partir dos mesmos snapshots. */
export function computeIndicators(snapshots: ClientSnapshot[], now: Date): DashboardIndicators {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const all = snapshots.flatMap((s) => s.contents);
  const inMonth = all.filter(
    (c) => c.plannedDate && c.plannedDate.getFullYear() === now.getFullYear() && c.plannedDate.getMonth() === now.getMonth(),
  );
  return {
    activeClients: snapshots.length,
    plannedThisMonth: inMonth.length,
    awaitingCreation: all.filter((c) => c.status === "COPY").length,
    inProduction: all.filter((c) => c.status === "DESIGN").length,
    awaitingApproval: all.filter((c) => c.status === "VALIDATION").length,
    approvedNotScheduled: all.filter((c) => (c.status === "APPROVED" || c.status === "TO_SCHEDULE") && !c.scheduled).length,
    scheduled: all.filter((c) => c.scheduled && c.status !== "DONE").length,
    published: inMonth.filter((c) => c.status === "DONE").length,
    late: all.filter(
      (c) => c.plannedDate && c.plannedDate < today && ["COPY", "DESIGN", "VALIDATION", "APPROVED", "TO_SCHEDULE"].includes(c.status),
    ).length,
  };
}
