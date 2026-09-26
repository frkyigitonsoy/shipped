# Architecture

Shipped is **one Next.js app** on Vercel and **one Postgres database** on Supabase. There's no separate backend, no queue and no cache server. v2 adds two outside services for AI: Anthropic (Claude) for words and OpenAI for speech-to-text; both are optional. This page explains how those two halves cooperate, then follows three real requests from start to finish.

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
 │  Vercel (region fra1)        │ REST over │  Supabase (Frankfurt)            │
 │  Next.js 16                  │  HTTPS    │  Postgres 17                     │
 │   proxy.ts   login gate      │ ────────► │   16 tables, RLS on every one    │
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
                             Anthropic (Claude) ◄── lib/ai/client.ts (actions, /api/capture, /api/tick)
                             OpenAI speech-to-text ◄── /api/capture (audio in memory only)
```

supabase-js sends HTTPS requests to Supabase's REST API (PostgREST) and Auth API; PostgREST turns them into SQL inside Supabase, so the app never sends SQL itself.

## The parts, and what each is responsible for

| Part | Where | Job |
|---|---|---|
| **Proxy** | `proxy.ts` | Runs before every request: refreshes the login cookie, sends logged-out visitors to `/login`. |
| **Pages** (Server Components) | `app/(app)/**/page.tsx` (Today is `app/(app)/page.tsx`; also `log/`, `tracks/`, `tracks/[id]/gate/`, `plans/[id]/`, `stuck/`, `review/`, `settings/`) | Read your data straight from Postgres while rendering, and send finished HTML. |
| **Server actions** | `lib/actions/*.ts` | Every change you make (save, park, plan…): check you're logged in, validate with zod, apply the rule from `lib/rules.ts`, write, and return `{ok, data}` or `{ok:false, message}`. |
| **Business rules** | `lib/rules.ts` | "One live item per track", "parking needs a reason", "a plan needs 4+ words", gates. Pure functions, tested. |
| **Time** | `lib/time.ts` | Everything that turns "09:00 in Istanbul" into a UTC instant, and back. Pure, tested. |
| **Scheduler** | `app/api/tick/route.ts` + `lib/schedule.ts` | Every minute: create today's reminders, claim the due ones, skip what's stale or no longer relevant, send the rest, and on review-day evening send the partner email. |
| **Push** | `lib/push.ts`, `public/sw.js` | Encrypt and send to the phone; show the notification and open the right screen on tap. |
| **Email** | `lib/email.ts`, `lib/partner-email.ts` | Gather the week, build the partner summary (pure, tested), and send it via Resend. |
| **Database** | `supabase/migrations/` (`0001_init.sql`, `0002_partner_email_error.sql`) | Tables, the rules the data must obey (constraints), who may see what (RLS), and the atomic claim function. `supabase/tests/selftest.sql` proves it. |
| **Clock** | `pg_cron` in Supabase (`supabase/cron.sql`) | Knocks on `/api/tick` every minute. |

| **Tracks, steps, blocks** | `lib/tracks.ts`, `lib/steps.ts`, `lib/items.ts`, `lib/ramp.ts`, `lib/actions/{tracks,steps,blocks}.ts` | Tracks are rows (ADR 0015); triggers keep the cap, bets gates and archiving honest. Steps order an item's work; blocks and the ramp count focused time (ADR 0016). |
| **AI core** | `lib/ai/client.ts`, `lib/ai/models.ts`, `lib/ai/context.ts`, `lib/ai/prompts/*` | The one way to call a model: budget, timeout, structured JSON re-checked with zod, one retry, a cost row in `ai_calls`. Never throws (ADR 0017). |
| **Capture** | `app/(app)/capture/*`, `app/api/capture/route.ts`, `lib/capture/*`, `lib/actions/proposals.ts` | Voice or text → transcript → checked proposals → you accept, through the same write code as the forms (ADR 0018). |
| **Coaching, review copilot** | `lib/actions/coach.ts`, `lib/coach/*`, `lib/review/*`, `lib/actions/reviewCopilot.ts` | Suggestions only, checked in code; the review's numbers are computed first and the model only words them (ADR 0019, 0020). |
| **Notification wording** | `lib/notify/*` | The tick's compose step writes AI text a few minutes ahead; sending uses it only if it passed every check (ADR 0021). |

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
8. **Last-second checks**: `skipReason` asks whether anything changed since the row was created. If you'd tapped **Done** on Monday night, the row gets `error = 'skipped: plan already done'` and nothing is sent. (The same check stops a timer you stopped, a gate you already decided, a parked item you already handled, and a review day you moved.)
9. **Send**: the route loads your push subscriptions (one per device you enabled) and calls `sendPush` (`lib/push.ts`). `web-push` encrypts `{title, body, url: "/plans/<id>"}` for each device and POSTs it to Apple's push service, signed with the VAPID private key (ADR 0011).
10. **Record**: if Apple says a device is gone (404/410), that subscription row is deleted. If at least one device accepted the push, `sent` goes up by one. If none did, `failed` goes up and the first device's failure message is written to the row's `error`. Either way it is **not retried** (at most once, ADR 0008). (A user with no devices at all gets `error = 'no devices'`.) The route logs one line: `{"materialised":0,"sent":1,"failed":0,"ms":180}`.

**On the phone:**
11. Apple delivers the push. iOS wakes `public/sw.js`, whose `push` handler calls `showNotification("If-then plan", {body: "If 07:30 at my desk, then I…"})`. It *always* shows something, because iOS punishes silent pushes.
12. You tap it. The `notificationclick` handler focuses Shipped if it's open (or opens it) at `/plans/<id>`, which shows the sentence and **Start 10 minutes**.

What makes this safe to run every minute, forever: step 5 can't create a duplicate (unique dedupe key), step 6 can't hand the same row to two ticks (atomic claim), and step 7 stops a burst of old reminders after downtime.

### (c) The Sunday partner email

It's Sunday (your review day). Whether or not you did the review, your partner gets your week (spec §1.7).

1. **Every minute**, pg_cron calls `/api/tick` exactly as in trace (b). Steps 1–3 run as always.
2. **Step 4 in `app/api/tick/route.ts`** looks at every user with a `partner_email`: is it their review day (`localDayOfWeek(now, tz) === review_dow`), and is it 21:00 or later there (`localTime(now, tz) >= "21:00"`)? Before 21:00 nothing happens. At 21:00 the week is `reviewWeekOf(today)` (`lib/time.ts`): the Monday-to-Sunday week with most of its days behind you. For a Sunday review that's the Monday that started this week; for a Monday–Wednesday review it's the week before.
3. **Claim the week.** It inserts `(user_id, week_start)` into `partner_emails` with "on conflict do nothing". The primary key lets exactly one insert succeed. The tick at 21:00 gets the row back; the ticks at 21:01, 21:02… get nothing and move on. It's the same at-most-once trick as the notification claim (ADR 0008).
4. **Compose.** `composePartnerEmail` (`lib/partner-email.ts`) gathers the week with five queries, filtered by your `user_id` (the scheduler uses the service role, which sees everyone): was this week's review completed; the week's log entries; what's live; next week's plans; gate decisions made this week. `buildPartnerEmail` (`lib/email.ts`, pure and tested) turns that into plain text. The subject is "Yiğit's week — 21–27 Sep 2026".
5. **Send.** `sendEmail` calls Resend with an **idempotency key** `partner-email/<user>/<week>`. If the same key arrives twice within 24 hours, Resend sends once: a second guard, in case two ticks ever raced past step 3.
6. **Record the outcome.**
   - Sent: the row stays, and Settings shows "Last sent: the week of 21 Sep".
   - A temporary failure (network, Resend down, rate limit): the row is deleted, so the next tick tries again. After midnight it's no longer review day, so it stops.
   - A permanent failure (for example the test sender refusing your partner's address): the row stays with `error` filled in (migration 0002). It's not retried, and Settings shows the reason in orange.
7. A one-line JSON log (`{"partner_email":"sent","week":"2026-09-21"}`) shows up in Vercel's logs.

The **Preview to me / Test to partner** buttons in Settings call `sendPartnerEmailTest` (`lib/actions/email.ts`). It composes the same email *as you* (through RLS, no service role), marks it `[Test]`, and doesn't touch `partner_emails`, so a test never counts as the week's real email.

### (d) A voice capture, end to end

```
 mic (tab bar) ─► /capture: MediaRecorder, ≤ 3:00, 64 kbit/s
       │  FormData (audio/mp4 on iOS), ≤ 4 MB
       ▼
 POST /api/capture ──► OpenAI gpt-transcribe (in memory; audio dropped after)
       │  transcript
       ▼
 captures row ──► context pack (tracks, live items, next steps, plans, last 7 days)
       │
       ▼
 Claude Haiku 4.5: { proposals: [...] }  (structured JSON)
       │
       ▼
 checks in code: quote in transcript? ids known? plan in the future? form schemas? ≤ 12
       │  kept → proposals rows (pending)     dropped → "Couldn't place 2 things"
       ▼
 /capture/<id>: Accept / Edit then accept / Discard
       │  Accept = the same lib/items.ts, lib/plans.ts, lib/log.ts … as the forms
       ▼
 items, steps, plans, log (v1 rules apply)
```

1. **Record.** The mic opens `/capture`. The permission prompt comes straight from the tap (iOS). Stopping posts the audio to `/api/capture`.
2. **Transcribe.** The route checks your session and the 4 MB limit, sends the audio to OpenAI with no language hint (you mix Turkish and English), logs the cost, and lets the audio go. Only the words are saved.
3. **Propose.** The fast model reads the transcript with a compact picture of your tracks and plans and returns proposals, each with the exact words it came from.
4. **Check.** Code drops anything whose quote isn't in what you said, that points at an id it wasn't shown, or that is a plan in the past. The rest are stored as *pending*.
5. **Decide.** You accept, edit or discard each card. Accepting runs the normal write path, so a second live item in a track still gets the park/retire/done dialog. Unanswered suggestions expire after 7 days.

If there's no key, the budget is used up, or anything fails, your words are still saved and the screen says so in one line.

## What happens where, at a glance

| When | What runs | Where |
|---|---|---|
| You open a page | proxy → page reads Postgres as you → HTML | Vercel fra1 ↔ Supabase |
| You press Save | server action → rules → write as you → page refreshes | Vercel ↔ Supabase |
| Every minute | pg_cron → pg_net → `/api/tick` → materialise → claim → push → (Sunday) email | Supabase → Vercel → Apple/Resend |
| You tap a notification | service worker → focus the app → open the notification's URL | iPhone |
