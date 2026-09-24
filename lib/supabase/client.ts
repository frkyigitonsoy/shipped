/**
 * Supabase client for code running **in the browser** (Client Components).
 *
 * Same public key and the same row-level security as the server client: the
 * browser can only ever see the logged-in user's rows. Most reads and writes
 * go through Server Components and server actions instead (ADR 0010), so this
 * is used rarely.
 *
 * The NEXT_PUBLIC_ variables are written out literally on purpose: Next.js
 * replaces these exact expressions with their values at build time. Reading
 * them any other way (e.g. process.env[name]) would give `undefined` in the browser.
 */
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "./database.types";

export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
