# Architecture

Shipped is **one Next.js app** on Vercel and **one Postgres database** on Supabase. There's no separate backend, no queue and no cache server. This page explains how those two halves cooperate, then follows three real requests from start to finish.

## The picture

```
 ┌──────────────────────────────┐
 │  iPhone: Shipped on the Home │   pages (HTML), server actions (form posts),
 │  Screen (a PWA, ADR 0001)    │   push notifications arriving via Apple
 │  public/sw.js receives pushes│
 └───────────────┬──────────────┘
                 │ HTTPS
                 ▼
 ┌──────────────────────────────┐          ┌──────────────────────────────────┐
 │  Vercel (region fra1)        │  SQL over │  Supabase (Frankfurt)            │
 │  Next.js 16                  │  HTTPS    │  Postgres 17                     │
 │   proxy.ts   login gate      │ ────────► │   9 tables, RLS on every one     │
 │   app/…      pages           │ (publish- │   Auth (magic link + code)       │
 │   lib/actions server actions │  able key │   pg_cron: every minute ─────┐   │
 │   app/api/tick  scheduler    │  + your   │   pg_net: HTTP from SQL      │   │
 │                              │  session) │   Vault: the tick secret     │   │
 │   /api/tick uses the SECRET  │ ────────► │                              │   │
 │   key (service role)         │           │                              │   │
 └───────▲───────────┬──────────┘           └──────────────────────────────┼───┘
         │           │ Web Push (VAPID)                                     │
         │           ▼                                                      │
         │   Apple / Google push service ──► the phone                      │
         │                                                                  │
         └───── POST /api/tick  (Authorization: Bearer <secret from Vault>) ◄┘
                             Resend (weekly partner email) ◄── /api/tick
```

## The parts, and what each is responsible for

| Part | Where | Job |
|---|---|---|
| **Proxy** | `proxy.ts` | Runs before every request: refreshes the login cookie, sends logged-out visitors to `/login`. |
| **Pages** (Server Components) | `app/(app)/*/page.tsx` | Read your data straight from Postgres while rendering, and send finished HTML. |
| **Server actions** | `lib/actions/*.ts` | Every change you make (save, park, plan…): check you're logged in, validate with zod, apply the rule from `lib/rules.ts`, write, and return `{ok, data}` or `{ok:false, message}`. |
| **Business rules** | `lib/rules.ts` | "One live item per track", "parking needs a reason", "a plan needs 4+ words", gates. Pure functions, tested. |
| **Time** | `lib/time.ts` | Everything that turns "09:00 in Istanbul" into a UTC instant, and back. Pure, tested. |
| **Scheduler** | `app/api/tick/route.ts` + `lib/schedule.ts` | Every minute: create today's reminders, claim the due ones, send them, and on Sunday evening send the partner email. |
| **Push** | `lib/push.ts`, `public/sw.js` | Encrypt and send to the phone; show the notification and open the right screen on tap. |
| **Email** | `lib/email.ts` | Build and send the weekly partner summary via Resend. |
| **Database** | `supabase/migrations/0001_init.sql` | Tables, the rules the data must obey (constraints), who may see what (RLS), and the atomic claim function. |
| **Clock** | `pg_cron` in Supabase (`supabase/cron.sql`) | Knocks on `/api/tick` every minute. |

## Four ideas that explain most of the code

1. **The database is the last line of defence.** Rules that can be constraints are (ADR 0006, 0014), so they hold even if app code has a bug.
2. **Everything the browser touches runs as *you*.** Server code uses your session and the public key, and row-level security limits every query to your rows. Only the scheduler holds the secret key (ADR 0005).
3. **Notifications are rows before they are pushes.** Every reminder is first a row in `notifications` with a unique *dedupe key*, and is sent only by whoever *claims* it. That's how "at most once" survives retries and overlapping runs (ADR 0008).
4. **Store instants in UTC, think in local time.** `timestamptz` everywhere. Conversions happen only in `lib/time.ts` (ADR 0009).

## Three requests, end to end

### (a) Saving a log entry
*Written in M1, once `/log` exists.*

### (b) A plan notification firing
*Written in M2, once the scheduler exists.*

### (c) The Sunday partner email
*Written in M4, once the email exists.*

## What happens where, at a glance

| When | What runs | Where |
|---|---|---|
| You open a page | proxy → page reads Postgres as you → HTML | Vercel fra1 ↔ Supabase |
| You press Save | server action → rules → write as you → page refreshes | Vercel ↔ Supabase |
| Every minute | pg_cron → pg_net → `/api/tick` → materialise → claim → push → (Sunday) email | Supabase → Vercel → Apple/Resend |
| You tap a notification | service worker → focus the app → open the notification's URL | iPhone |
