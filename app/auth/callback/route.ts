/**
 * Where the login link in the email lands (ADR 0004).
 *
 * Two kinds of link can arrive here:
 *   ?token_hash=…&type=email   our email template's link. It works in any
 *                              browser, because the proof is in the link itself.
 *   ?code=…                    Supabase's default link (PKCE). It works only in
 *                              the browser that asked for it, because that
 *                              browser holds the matching secret in a cookie.
 * Either way we swap it for a session cookie and send you into the app.
 *
 * This is a route handler (not a page) because it only redirects: nothing to show.
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNext(searchParams.get("next"));

  const supabase = await createClient();
  let failed = true;

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    failed = Boolean(error);
    if (error) console.error("[shipped] auth callback (token_hash):", error.message);
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    failed = Boolean(error);
    if (error) console.error("[shipped] auth callback (code):", error.message);
  }

  if (failed) {
    const login = new URL("/login", origin);
    login.searchParams.set("error", "link");
    return NextResponse.redirect(login);
  }
  return NextResponse.redirect(new URL(next, origin));
}
