import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next.js 16 can write an "agent rules" block into CLAUDE.md/AGENTS.md every
  // time `next dev` starts. CLAUDE.md is the owner's file, so we switch that off.
  agentRules: false,
};

export default nextConfig;
