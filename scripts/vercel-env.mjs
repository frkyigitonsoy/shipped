// Copies the settings from .env.local into the Vercel project's Production environment.
//
//   npm run vercel-env -- https://<your-production-domain>
//
// Why a script: typing secrets into a dashboard invites typos and screenshots.
// This reads .env.local and hands each value to `vercel env add` through
// standard input. Values are never printed, and never appear in the list of
// running processes (which command-line arguments would).
// NEXT_PUBLIC_APP_URL is set to the URL you pass, not your local one.
// Needs a one-time `npx vercel@latest login` and `npx vercel@latest link` first.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const appUrl = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!/^https:\/\/[^/]+$/.test(appUrl)) {
  console.error("Usage: npm run vercel-env -- https://<your-production-domain>   (https, no path)");
  process.exit(1);
}

const NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TICK_SECRET",
  "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "NEXT_PUBLIC_APP_URL",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "MAX_AI_USD_PER_DAY",
];

const local = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].trim()]),
);
local.NEXT_PUBLIC_APP_URL = appUrl;

let failures = 0;
for (const name of NAMES) {
  const value = local[name];
  if (!value) {
    console.log(`- ${name}: empty in .env.local, skipped (that feature stays off until you set it)`);
    continue;
  }
  // --force replaces an existing value. Production values are "sensitive" by
  // default on Vercel: they can be replaced but never viewed again.
  const result = spawnSync("npx", ["--yes", "vercel@latest", "env", "add", name, "production", "--force"], {
    input: value,
    encoding: "utf8",
  });
  if (result.status === 0) {
    console.log(`✓ ${name}`);
  } else {
    failures++;
    // Show Vercel's error message (it never contains the value we piped in).
    console.log(`✗ ${name}: ${(result.stderr || result.stdout).trim().split("\n").slice(-2).join(" ")}`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} variable(s) failed. Are you logged in (npx vercel@latest login) and linked (npx vercel@latest link)?`);
  process.exit(1);
}
console.log("\nDone. Redeploy so the app picks them up: npx vercel@latest deploy --prod");
