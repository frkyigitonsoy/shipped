// Vitest configuration (ADR 0012). Tests live in tests/ and need no database or network.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Understand the "@/lib/..." imports, using the "paths" from tsconfig.json.
    tsconfigPaths: true,
    alias: {
      // Next.js provides `server-only` itself (it makes the build fail if a
      // browser bundle imports a server file). Vitest isn't Next.js, so point
      // it at Next's own empty stand-in: in tests, "server-only" is a no-op.
      "server-only": fileURLToPath(new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
