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

You type "Sent the proposal to Deniz" on `/log` and tap **Log it**.

1. **Browser → server action.** `app/(app)/log/LogForm.tsx` renders an `<ActionForm action={saveLogEntry}>`. React sends the form's fields to the server as a POST to the current page, tagged with the action's id. You never write that request by hand; `'use server'` in `lib/actions/log.ts` makes it possible.
2. **Proxy.** `proxy.ts` runs first. It reads your Supabase cookie, refreshes the session if it's close to expiring, and lets the request through (you're logged in).
3. **Who is asking?** `saveLogEntry` calls `findViewer()` (`lib/viewer.ts`). That creates a Supabase client *as you* (`lib/supabase/server.ts`: public key + your cookie), verifies your login token (`getClaims()`), loads your settings row, and computes **your** today: `localDate(now, "Europe/Istanbul")`. At 00:30 in Istanbul that's already the new day, although it's still yesterday in UTC.
4. **Is the input well-formed?** `logEntrySchema.safeParse(...)` (`lib/schemas.ts`) trims the text, requires "moved forward", caps lengths and turns empty optional fields into nothing. A bad input returns `{ ok: false, message: "What moved forward? One line is enough." }`, which the form shows above the button.
5. **Write, as you.** `supabase.from("log_entries").insert({ user_id: <your id>, entry_date: <your today>, … })` goes over HTTPS to Supabase's API (PostgREST), which turns it into SQL and runs it as the `authenticated` role with your id attached. Postgres then checks:
   - **the grant**: may `authenticated` insert into `log_entries`? Yes.
   - **the RLS policy** "own rows": is `user_id` your id? Yes. (If the code had a bug and sent another id, Postgres would refuse.)
   - **the CHECK** `moved_forward ~ '\S'`: is there real text? Yes.
   - **the composite foreign key**, if you linked an item: does `(item_id, your id)` exist in `items`?
6. **Count.** A second query, `select count(*)` with `head: true` (count only, no rows), gets the new total, also through RLS, so it's *your* total.
7. **Refresh and answer.** `refreshAll()` marks every page as stale, and the action returns `{ ok: true, data: { count: 143 } }`. The form resets and shows "Logged. That's 143." for four seconds. Today's big number will read 143 the next time it renders.

If anything fails in steps 3–5, the user sees a sentence (`lib/db-errors.ts` maps Postgres codes like `23514` to words), never a stack trace (spec §12).

### (b) A plan notification firing

On Monday evening you add a plan: *If Tuesday 07:30 at my desk, then I open the draft and write the intro.*

**When you save it (Monday):**
1. `createPlan` (`lib/actions/plans.ts`) validates the form, checks the action has at least 4 words (`checkPlanAction`), and converts "Tuesday 07:30 in Istanbul" to `2026-09-29T04:30:00Z` with `zonedToUtc` (ADR 0009).
2. It inserts the `plans` row, then immediately the matching `notifications` row: kind `plan`, dedupe key `plan:<id>`, `fire_at` = 04:30 UTC, body "If 07:30 at my desk, then I open the draft and write the intro." (`planNotification` in `lib/schedule.ts`). The database allows a logged-in user exactly this kind of insert (ADR 0005).

**Every minute from then on:**
3. `pg_cron` runs the `shipped-tick` job inside Postgres. It reads the secret from Vault and calls `net.http_post` → `POST https://<app>/api/tick` with `Authorization: Bearer <secret>`.
4. On Vercel, `proxy.ts` lets `/api/tick` straight through (no cookie needed). `app/api/tick/route.ts` compares the header with `TICK_SECRET` using `timingSafeEqual`. A wrong secret gets `401`.
5. **Materialise**: the route builds today's morning/evening/review/gate/park rows for every user and inserts them "on conflict do nothing". Our plan row already exists and isn't touched.

**Tuesday, the first tick at or after 07:30 local (04:30 UTC):**
6. **Claim**: `claim_due_notifications(50)` runs one SQL statement: find unsent rows with `fire_at <= now()`, lock them (`for update skip locked`), stamp `sent_at = now()`, and return them. Our row is now claimed by this tick alone. A second tick running at the same moment skips it.
7. **Stale check**: the row is a few seconds late, not more than 2 hours, so it will be sent.
8. **Last-second checks**: `skipReason` asks whether the plan was already marked done. If you'd tapped **Done** on Monday night, the row gets `error = 'skipped: plan already done'` and nothing is sent.
9. **Send**: the route loads your push subscriptions (one per device you enabled) and calls `sendPush` (`lib/push.ts`). `web-push` encrypts `{title, body, url: "/plans/<id>"}` for each device and POSTs it to Apple's push service, signed with the VAPID private key (ADR 0011).
10. **Record**: if at least one device accepted it, `sent` goes up by one. If Apple says a device is gone (404/410), that subscription row is deleted. Any other failure is written to the row's `error` and **not retried** (at most once, ADR 0008). The route logs one line: `{"materialised":0,"sent":1,"failed":0,"ms":180}`.

**On the phone:**
11. Apple delivers the push. iOS wakes `public/sw.js`, whose `push` handler calls `showNotification("If-then plan", {body: "If 07:30 at my desk, then I…"})`. It *always* shows something, because iOS punishes silent pushes.
12. You tap it. The `notificationclick` handler focuses Shipped if it's open (or opens it) at `/plans/<id>`, which shows the sentence and **Start 10 minutes**.

What makes this safe to run every minute, forever: step 5 can't create a duplicate (unique dedupe key), step 6 can't hand the same row to two ticks (atomic claim), and step 7 stops a burst of old reminders after downtime.

### (c) The Sunday partner email
*Written in M4, once the email exists.*

## What happens where, at a glance

| When | What runs | Where |
|---|---|---|
| You open a page | proxy → page reads Postgres as you → HTML | Vercel fra1 ↔ Supabase |
| You press Save | server action → rules → write as you → page refreshes | Vercel ↔ Supabase |
| Every minute | pg_cron → pg_net → `/api/tick` → materialise → claim → push → (Sunday) email | Supabase → Vercel → Apple/Resend |
| You tap a notification | service worker → focus the app → open the notification's URL | iPhone |
