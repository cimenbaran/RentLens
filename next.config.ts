import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const config: NextConfig = {
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
};

export default config;
