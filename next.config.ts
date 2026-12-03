import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const staticPreview = process.env.NEXT_PUBLIC_RENTLENS_STATIC === "1";

const config: NextConfig = {
  ...(staticPreview && {
    output: "export",
    basePath: process.env.NEXT_PUBLIC_RENTLENS_BASE_PATH ?? "",
  }),
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
};

export default config;
