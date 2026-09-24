import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next.js 16 can write an "agent rules" block into CLAUDE.md/AGENTS.md every
  // time `next dev` starts. CLAUDE.md is the owner's file, so we switch that off.
  agentRules: false,

  // Phones must never keep an old copy of the service worker: a fix to
  // public/sw.js should reach them on their next visit (ADR 0011).
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
