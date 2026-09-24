"use server";
/**
 * Login and logout (ADR 0004).
 *
 * One email carries both a link and a code:
 *   - requestLoginCode: asks Supabase to email them.
 *   - verifyLoginCode:  checks the typed code. This path works inside the
 *     iPhone Home Screen app, where a tapped link would open Safari instead.
 *   - The link path is app/auth/callback/route.ts.
 */
import { redirect } from "next/navigation";
import { publicEnv } from "@/lib/env";
import { safeNext } from "@/lib/safe-next";
import { emailSchema, firstIssue, formToObject, otpSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, type FormState } from "./result";

export async function requestLoginCode(_prev: FormState<{ email: string }>, form: FormData): Promise<FormState<{ email: string }>> {
  const parsed = emailSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { email, next } = parsed.data;

  const supabase = await createClient();
  const callback = new URL("/auth/callback", publicEnv.appUrl);
  callback.searchParams.set("next", safeNext(next));

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: callback.toString(),
      // New accounts are refused anyway once signups are disabled in the dashboard
      // (docs/SETUP.md). Until then, the first login creates the owner's account.
      shouldCreateUser: true,
    },
  });

  if (error) {
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return fail("Too many emails in a short time. Wait a minute, then try again. Your last code still works.");
    }
    if (error.code === "email_address_not_authorized") {
      return fail("Supabase's built-in email only sends to members of your Supabase organisation. See docs/SETUP.md.");
    }
    if (error.code === "signup_disabled" || error.code === "otp_disabled") {
      return fail("That email doesn't have an account here.");
    }
    console.error("[shipped] signInWithOtp:", error);
    return fail("Couldn't send the email. Check the address and try again.");
  }
  return ok({ email });
}

export async function verifyLoginCode(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = otpSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { email, token, next } = parsed.data;

  const supabase = await createClient();
  // type "email" = the code from a sign-in email. On success Supabase sets the
  // session cookie in *this* app (Safari or the Home Screen app, whichever you typed it in).
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) {
    return fail("That code didn't work. It may have expired (codes last an hour) or been replaced by a newer email.");
  }
  // redirect() works by throwing, so it must not sit inside a try/catch.
  redirect(safeNext(next));
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  // "local" signs out this device only. The default ("global") would also sign
  // out your phone when you sign out on your laptop.
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
