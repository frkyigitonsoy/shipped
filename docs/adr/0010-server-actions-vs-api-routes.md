# ADR 0010: Server actions for the UI, one API route for the scheduler

**Status:** Accepted · **Date:** 2026-09-25

## Context

The browser needs to *change* things: save a log entry, park an item, create a plan. In Next.js there are two ways to run server code in response to the browser:

- **API route** (route handler): a file like `app/api/items/route.ts` exporting `POST(request)`. The browser calls it with `fetch('/api/items', { method: 'POST', body: … })` and gets JSON back. It's a classic HTTP endpoint that anyone who knows the URL can call.
- **Server action**: an `async` function in a file marked `'use server'` (ours are in `lib/actions/`). A form can use it directly (`<form action={saveLogEntry}>`), or a Client Component can call it like a normal function. Next.js turns the call into an HTTP request behind the scenes.

## Options considered

**A. API routes for everything.**
- Plus: explicit HTTP endpoints you can call with `curl` and reuse from other clients. The request/response model is familiar from any backend course.
- Minus: every write needs a route file, a `fetch` call, JSON parsing on both sides and hand-kept types that match. Forms need JavaScript to work. There's more code to read for the same behaviour.

**B. Server actions for everything, including the scheduler.**
- Plus: one pattern everywhere.
- Minus: a server action can't be called by `pg_cron`. The scheduler is a machine calling a URL with a secret header, which is exactly what an HTTP endpoint is for.

**C. Server actions for the UI, an API route for the scheduler (chosen).**
- Plus: UI writes are plain function calls with shared TypeScript types, and forms submit even before JavaScript loads. Next.js adds protection against cross-site form posts (actions only accept POSTs from the same origin). The one machine-to-machine entry point (`/api/tick`) is an explicit, secret-protected endpoint that you can `curl` by hand.
- Minus: two patterns to learn. Server actions look like normal functions but are **public endpoints**: anyone can call them with any arguments. So every action must check the user and validate its input, exactly as an API route would.

## Decision

- **Reads**: Server Components query Supabase directly while rendering (no endpoint at all).
- **Writes from the UI**: server actions in `lib/actions/{items,plans,log,stuck,review,settings,push}.ts`. Every action:
  1. checks the logged-in user (`getUserId`; returns an error if none),
  2. validates its input on the server with a zod schema (from `lib/schemas.ts`, whatever the browser sent; the forms themselves only use HTML checks like `required`). Two tiny actions take one plain argument instead: `removePushSubscription(endpoint)` and `sendPartnerEmailTest("me" | "partner")`,
  3. applies the business rule from `lib/rules.ts`,
  4. writes through the user's Supabase client (RLS applies),
  5. returns `{ ok: true, data } | { ok: false, message }`. It never throws to the UI, so nothing crashes to a blank screen (spec §12).
- **Machine entry point**: `app/api/tick/route.ts`, `POST` only, authenticated by `Authorization: Bearer <TICK_SECRET>`.
- **Auth plumbing**: `app/auth/callback/route.ts` is a route handler because it's the target of a link in an email (a GET with query parameters), not a form.

## Consequences

- The `ActionResult` type in `lib/actions/result.ts` is the contract between every action and the UI.
- The UI shows `message` from failed actions verbatim, so messages are written for a human ("Say why you're parking it."), not a developer.
- After a write, actions call `revalidatePath()` so the next render shows fresh data.

## What would make us revisit this

- A second client (a native app, a CLI, a shortcut) needs to write data. Then its writes become API routes (or it talks to Supabase directly under RLS).
