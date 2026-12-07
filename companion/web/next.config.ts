import { existsSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

// Locally, the app shares companion/.env (THERAPIST_TOKEN and any backend
// overrides) with the MCP server. On Vercel the variables come from the
// project settings and this file does not exist.
const sharedEnv = path.join(process.cwd(), "..", ".env");
if (existsSync(sharedEnv)) process.loadEnvFile(sharedEnv);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
