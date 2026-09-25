# ADR 0004: Magic link + one-time code, not passwords or OAuth

**Status:** Accepted · **Date:** 2026-09-25 · **Updated:** 2026-09-25 (login emails go through Resend's SMTP; see Consequences)

## Context

The app has exactly one user and no signup flow (spec §1 non-goals). Login must work in three places: a desktop browser, Safari on the iPhone, and the **Home Screen app** on the iPhone. That last one is the one that matters.

An iPhone quirk decides the design: **a Home Screen web app has its own cookie storage, separate from Safari.** When you tap a link in the Mail app, it opens in Safari, not in the installed app. So a classic magic link logs *Safari* in, while the Home Screen app, where you actually use Shipped, stays logged out.

Three more terms:
- **Magic link:** a one-time login link sent by email; clicking it proves you own the address.
- **OTP (one-time password):** a short code, here 6 digits, sent by email and typed into the app. Same proof, but it doesn't depend on which app opens the link.
- **PKCE** ("pixie"): a safety mechanism where the browser that *asks* for the login keeps a secret, and the link only works in that same browser. It's what makes a stolen link useless, and also why a link requested in the Home Screen app fails in Safari.

## Options considered

**A. Email + password.**
- Plus: works everywhere, including the Home Screen app.
- Minus: a password to create, store and reset; reset flows are more surface to build and to get wrong. Supabase supports it, but it adds UI the spec doesn't want.

**B. OAuth ("Sign in with Google/Apple").**
- Plus: one tap, no password.
- Minus: the OAuth redirect has the same Safari-vs-Home-Screen problem. "Sign in with Apple" needs an Apple Developer account (ADR 0001 avoided one). And it means configuring an OAuth app with Google, for one user.

**C. Magic link only.**
- Plus: no password, simplest to build; it's what the spec asks for.
- Minus: broken in the Home Screen app for the reason above.

**D. Magic link + the same email carrying a 6-digit code (chosen).**
- Plus: on a laptop, click the link; in the Home Screen app, type the code. One email, one Supabase call (`signInWithOtp`), two ways to finish. No password exists to leak.
- Minus: you must edit two email templates in the Supabase dashboard once (which Supabase only allows with custom SMTP, see Consequences), Magic Link and Confirm signup, so each includes the code (`{{ .Token }}`) and a link that works in any browser (`token_hash`). Supabase uses Confirm signup for the very first login (that's when `signInWithOtp` creates the account) and Magic Link after that. Covered in `docs/SETUP.md` §2.6.

## Decision

- `app/login/page.tsx` renders the two-step form in `app/login/LoginForm.tsx`: it asks for the email, then says "We sent an email to <your email>. Type the code from it here. On a computer you can also just tap the link.", with a box for the code.
- A server action calls `supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: <app>/auth/callback } })`.
- **Link path:** `app/auth/callback/route.ts` accepts either `?token_hash=…&type=email` (works in any browser; this is what our email template sends) or `?code=…` (Supabase's default PKCE link, which works only in the browser that asked). It then sets the session cookie and redirects to the link's `next` page if it has one (checked by `lib/safe-next.ts`), otherwise to `/`. Our template's `token_hash` link carries no `next`, so it lands on `/`. A failed or expired link goes to `/login?error=link`.
- **Code path:** a server action calls `supabase.auth.verifyOtp({ email, token, type: 'email' })`, which sets the session cookie in *whatever* app you typed it in.
- After the owner's first login, **new signups are disabled** in the Supabase dashboard (SETUP.md). The login form then only works for the existing account.
- Sessions live in cookies managed by `@supabase/ssr` and are refreshed by `proxy.ts` on each request.

## Consequences

- **Login emails go through Resend's SMTP server (update, found during setup).** Since 3 June 2026, free-plan Supabase projects created after that date can't edit email templates unless "custom SMTP" or a Send Email hook is set up. The default template has a link but no code, so without the edit the Home Screen app can't log in at all. Options:
  1. *Resend's SMTP (chosen).* Resend is already in the stack for the partner email (spec §4), so it's one more API key and a form in the dashboard, with no code.
  2. *A Send Email hook.* Supabase hands every auth email (with the code) to an endpoint of ours, and our code sends it through Resend's API. It works, but it's a new public endpoint to secure and test, for the same result.
  3. *Upgrade Supabase to Pro* (about $25/month). Unlocks templates but costs money for a one-person app.
  4. *Passwords instead of a code* (option A). Brings back the reset flow this ADR avoided.

  What it costs: logging in now depends on Resend as well as Supabase. With the test sender `onboarding@resend.dev`, login emails only reach the Resend account's own address until a domain is verified in Resend (and Resend doesn't document the test sender over SMTP at all; if it's refused, a verified domain is required). Supabase caps custom-SMTP sending at 30 emails an hour by default (Authentication → Rate Limits), with 60 seconds between codes for the same address. What it removes: the built-in sender's "members of your Supabase organisation only" rule and its few-per-hour limit. Setup is `docs/SETUP.md` §2.6; troubleshooting is RUNBOOK → "Login emails".
- Losing access to the email address means losing access to the app. Acceptable for a personal tool.

## What would make us revisit this

- iOS starts sharing cookies between Safari and Home Screen apps, or opening links in the installed app. Then the code becomes optional.
- Passkeys become easy in Supabase Auth for web apps. They'd remove email from the login loop entirely.
- A second user needs onboarding: then signup, and probably OAuth, come back into scope.
