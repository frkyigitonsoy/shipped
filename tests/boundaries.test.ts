// Static checks on the codebase itself (ADR 0012).
//
// Some rules aren't about what the code *does* but about *where* things are
// allowed to appear. Spec rule 8: "The service-role key is used only by the
// scheduler route." A test that reads the source files enforces that for every
// future change, not just today's.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCANNED_DIRS = ["app", "lib", "components"];
const SCANNED_ROOT_FILES = ["proxy.ts", "instrumentation.ts"];

function sourceFiles(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // directory doesn't exist (yet)
    }
    for (const name of entries) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push({ path: relative(ROOT, full), text: readFileSync(full, "utf8") });
    }
  };
  for (const d of SCANNED_DIRS) walk(join(ROOT, d));
  for (const f of SCANNED_ROOT_FILES) {
    try {
      out.push({ path: f, text: readFileSync(join(ROOT, f), "utf8") });
    } catch {
      /* optional file */
    }
  }
  return out;
}

const files = sourceFiles();

describe("the service-role key stays in the scheduler (spec rule 8, ADR 0005)", () => {
  it("only the tick route and its email/push helpers import the service-role client", () => {
    const allowed = new Set(["app/api/tick/route.ts", "lib/supabase/service.ts"]);
    const importers = files
      .filter((f) => /from\s+["'](@\/lib\/supabase\/service|\.\.?\/.*supabase\/service)["']/.test(f.text))
      .map((f) => f.path)
      .filter((p) => !allowed.has(p));
    expect(importers).toEqual([]);
  });

  it("the raw key is only named by lib/env.ts, the service client and the scheduler", () => {
    const allowed = new Set(["lib/env.ts", "lib/supabase/service.ts", "app/api/tick/route.ts"]);
    const readers = files.filter((f) => f.text.includes("SUPABASE_SERVICE_ROLE_KEY")).map((f) => f.path);
    expect(readers.filter((p) => !allowed.has(p))).toEqual([]);
  });

  it("the service-role client refuses to be bundled for the browser", () => {
    const service = files.find((f) => f.path === "lib/supabase/service.ts");
    expect(service, "lib/supabase/service.ts should exist").toBeDefined();
    expect(service!.text).toMatch(/import\s+["']server-only["']/);
  });
});

describe("secrets never get a NEXT_PUBLIC_ name (spec §8)", () => {
  it("no secret is exposed to the browser bundle", () => {
    const leaks = files.filter((f) =>
      /NEXT_PUBLIC_(SUPABASE_SERVICE|SERVICE_ROLE|TICK|VAPID_PRIVATE|RESEND|ANTHROPIC|OPENAI)/.test(f.text),
    );
    expect(leaks.map((f) => f.path)).toEqual([]);
  });

  it("client components don't import server-only modules", () => {
    const serverOnly = /from\s+["']@\/lib\/(env|push|email|supabase\/server|supabase\/service|ai\/[a-z/-]+)["']/;
    const offenders = files
      .filter((f) => /^\s*["']use client["']/m.test(f.text) && serverOnly.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});
