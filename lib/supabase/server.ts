/**
 * Supabase client for server code that acts **as the logged-in user**:
 * Server Components (reads), server actions and route handlers (writes).
 *
 * It uses the public (publishable) key plus the user's session cookie, so every
 * query runs as that user and row-level security applies (ADR 0005). This is
 * the client almost all code should use.
 *
 * Create a new client per request (it's cheap): it reads that request's cookies.
 */
import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";

export async function createClient() {
  // Next.js 16: cookies() is async and must be awaited (spec §15.2).
  const cookieStore = await cookies();

  return createServerClient<Database>(publicEnv.supabaseUrl, publicEnv.supabaseKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components can't set cookies while rendering. That's fine:
          // proxy.ts refreshes the session cookie on every request anyway.
        }
      },
    },
  });
}

/**
 * The logged-in user's id, verified. Returns null if not logged in.
 *
 * getClaims() checks the session token's signature (locally, using Supabase's
 * public keys), so a forged cookie can't pass. Never trust getSession() on the
 * server: it reads the cookie without verifying it.
 */
export async function getUserId(supabase: Awaited<ReturnType<typeof createClient>>): Promise<string | null> {
  const { data } = await supabase.auth.getClaims();
  return data?.claims.sub ?? null;
}
