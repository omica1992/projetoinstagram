import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";

// Um único PrismaClient por processo (evita esgotar conexões no hot-reload do Next.js)
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
