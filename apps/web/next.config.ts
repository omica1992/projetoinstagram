import { PrismaPlugin } from "@prisma/nextjs-monorepo-workaround-plugin";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pacotes do monorepo são publicados como TypeScript e compilados pelo Next
  transpilePackages: ["@mibia/core", "@mibia/db", "@mibia/ai", "@mibia/storage"],
  serverExternalPackages: ["bcryptjs", "bullmq"],
  experimental: {
    serverActions: { bodySizeLimit: "25mb" },
  },
  webpack: (config, { isServer }) => {
    // Copia o engine do Prisma para o bundle (necessário em monorepo com pnpm)
    if (isServer) config.plugins = [...config.plugins, new PrismaPlugin()];
    return config;
  },
};

export default nextConfig;
