import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  serverExternalPackages: ["@prisma/adapter-pg", "pg", "ioredis", "pdf-lib"],
  outputFileTracingRoot: import.meta.dirname,
};
export default config;
