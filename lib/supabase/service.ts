/**
 * Supabase client with the **service-role (secret) key**. It bypasses row-level
 * security and can read and write every user's rows.
 *
 * Spec rule 8: this is used ONLY by the scheduler (app/api/tick/route.ts),
 * which has no logged-in user and must act for all users. tests/boundaries.test.ts
 * fails the build if anything else imports this file. ADR 0005.
 *
 * `import "server-only"` makes the build fail if a browser bundle ever
 * imports this file, so the key can't leak into JavaScript sent to phones.
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "@/lib/env";
import type { Database } from "./database.types";

export function createServiceClient() {
  const env = requireEnv(["SUPABASE_SERVICE_ROLE_KEY"], "The scheduler");
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    // No user, no browser: don't try to store or refresh a login session.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
