// Fills in supabase/cron.sql with your real values and writes supabase/cron.local.sql.
//
//   npm run cron-sql -- https://<your-app>.vercel.app
//
// Why a script: the TICK_SECRET must be identical in three places (.env.local,
// Vercel, Supabase Vault). Copying it by hand invites typos, and this way the
// secret never has to be printed on screen or pasted into a chat.
// The output file is gitignored; delete it after you've run it.
import { readFileSync, writeFileSync } from "node:fs";

const appUrl = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!/^https:\/\/[^/]+$/.test(appUrl)) {
  console.error("Usage: npm run cron-sql -- https://<your-app>.vercel.app   (the production domain, https, no path)");
  process.exit(1);
}

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].trim()]),
);
const secret = env.TICK_SECRET;
if (!secret || secret.length < 32) {
  console.error("TICK_SECRET in .env.local is missing or shorter than 32 characters.");
  process.exit(1);
}
if (!/^[A-Za-z0-9]+$/.test(secret)) {
  // Keeps the SQL string literal safe without any escaping rules to get wrong.
  console.error("TICK_SECRET should be letters and digits only (openssl rand -hex 32 gives that).");
  process.exit(1);
}

const sql = readFileSync("supabase/cron.sql", "utf8")
  .replaceAll("<TICK_SECRET>", secret)
  .replaceAll("<NEXT_PUBLIC_APP_URL>", appUrl);
writeFileSync("supabase/cron.local.sql", sql, { mode: 0o600 });
console.log(`Wrote supabase/cron.local.sql for ${appUrl}.`);
console.log("Open it, copy everything, paste into Supabase -> SQL Editor -> Run. Then delete the file.");
