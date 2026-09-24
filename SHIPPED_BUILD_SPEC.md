# Shipped — build specification for Claude Code

**Version 1.0 · 25 September 2026 · Single-user personal tool, multi-user-ready**

---

## 0. How to use this document

You are building a complete, working app from this spec in one session, milestone by milestone (§14). Read all of it before writing code.

- **§1–2 are the contract.** If an implementation choice conflicts with the rules in §2, the rules win.
- **§3–12 are the design.** Follow the data model, the scheduling design and the screens. You may improve internals; do not change the data contracts without saying so in an ADR.
- **§13 is the learning layer. It is not optional.** The owner (Yiğit) will study this codebase after you build it. He has an MIS degree and is not yet a working developer. Every architectural choice must be documented as an ADR, and the code must be readable by someone learning it.
- **§15 lists 2026-specific traps.** Read it before the first line.

Keep moving parts few. Never leave the repo in a state where `npm run dev` fails. Stop and ask the human only when you need something only he can do (create accounts, paste keys, click in a dashboard). Batch those requests.

---

## 1. What we are building

**One line:** a phone-first web app that runs the owner's personal operating framework ("Evidence Over Eureka") and nudges him at the right moments, so that starting is easier than not starting.

**The framework, in brief:**

1. **Three tracks, one live item each.** `cash` (paid work from existing skills), `build` (one product bet at a time), `signal` (one public output per week). Everything else is parked with a review date, or retired with a lesson.
2. **If-then plans.** Every priority is written as "If [time/place], then I [specific action]". Each plan becomes a notification.
3. **Shipped log.** Every evening: what I moved forward, what I learned, tomorrow's first step. The only number shown prominently is the total count of log entries, which only goes up.
4. **Freeze protocol.** An "I'm stuck" button: name the feeling, read your forgiveness line, shrink the step to 10 minutes, start a timer.
5. **Weekly review (Sunday).** Opens with "What did you do about last week's priority?", then evidence, then WOOP (Wish, Outcome, Obstacle, Plan) for each track, ending in if-then plans for next week.
6. **6-week bets.** A `build` item carries pre-written continue/kill gates and an end date. When the date arrives, the gate review must be done before a new build item can go live.
7. **Accountability.** Every Sunday evening, a summary is emailed to one accountability partner, whether or not the review was done.

### Non-goals (do not build these)

- No streaks, no "missed days", no red counters, no scores, no gamification. The owner's inner critic is already harsh; the app shows progress, never failure.
- No AI features in v1 (a plan-quality coach is Phase 2).
- No native app, no App Store. PWA only.
- No signup flow beyond magic-link login for the one user. No billing, no landing page.
- No more notification types than the ones in §7.

---

## 2. Rules (invariants — enforce in code and tests)

1. **One live item per track, enforced in the database** (partial unique index), again in the server action (friendly error), and again in the UI (forced park/kill dialog). This is deliberate defense in depth and must be explained in an ADR.
2. **Parking requires a reason and a review date** (default today + 30 days). **Retiring requires a lesson** (one sentence).
3. **An if-then plan requires a trigger time and a concrete action.** Reject actions shorter than 4 words. Show the hint: "Name the exact first action, e.g. 'open the draft and write the intro'."
4. **Every notification is sent at most once** (dedupe key + atomic claim, §7). Running the scheduler twice must never double-notify.
5. **All times are stored in UTC and displayed in the user's time zone** (default `Europe/Istanbul`). Recurring prompts are defined in local time.
6. **Nothing is ever hard-deleted from the UI.** Items are parked, retired or marked done.
7. **Multi-user from the schema down.** Every table has `user_id` and row-level security, even though there is one user.
8. **The service-role key is used only by the scheduler route.** Everything the browser touches goes through the anon key and RLS.

---

## 3. Architecture

```
iPhone (PWA added to Home Screen)
   │  Next.js pages, server actions
   ▼
Next.js 16 on Vercel ──────────────► Supabase Postgres (RLS on every table)
   ▲                                     │
   │ POST /api/tick (Bearer secret)      │ pg_cron: every minute
   └─────────────────────────────────────┘ (pg_net http_post, secret from Vault)

/api/tick:
  1. materialise today's recurring notifications (insert ... on conflict do nothing)
  2. claim due notifications atomically (update ... set sent_at ... returning)
  3. send each via Web Push (VAPID) to every subscription of that user
  4. Sunday 21:00 local: send weekly partner email via Resend (once per week)
```

One app, one database, one scheduler. No separate backend, no queue service, no Redis.

---

## 4. Stack

| Layer | Choice | Why (explain in ADRs) |
|---|---|---|
| App | Next.js 16, App Router, TypeScript, Turbopack, Tailwind | Full-stack in one project; same stack as the owner's next project (Assay) |
| Hosting | Vercel Hobby | Free for personal, non-commercial use |
| DB / auth | Supabase: Postgres, Auth (magic link), `pg_cron`, `pg_net`, Vault | One store; scheduling inside the database |
| Push | Web Push with VAPID via the `web-push` npm package | Works in iOS PWAs added to the Home Screen; no Apple developer account needed |
| Email | Resend | Weekly partner email |
| Dates | `date-fns` + `date-fns-tz` | Time-zone-safe recurring prompts |
| Validation | `zod` | One schema shared by forms and server actions |
| Tests | `vitest` | Unit tests for the rules in §2 |

Do not add other dependencies without an ADR saying why and what the alternative was.

---

## 5. Environment variables

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        # server only; used by /api/tick only

TICK_SECRET=                      # 64 random chars; pg_cron -> /api/tick

NEXT_PUBLIC_VAPID_PUBLIC_KEY=     # npx web-push generate-vapid-keys
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:<owner email>

RESEND_API_KEY=
EMAIL_FROM=                       # verified domain, or onboarding@resend.dev for testing

NEXT_PUBLIC_APP_URL=              # deployed Vercel URL
```

`lib/env.ts` validates these at boot with zod and names any missing variable in plain language.

---

## 6. Data model

One migration: `supabase/migrations/0001_init.sql`. Every table has `user_id uuid not null references auth.users(id)` and an "own rows" RLS policy (`auth.uid() = user_id` for using and with check). No table defaults `user_id`; server code passes it from the session.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;
create extension if not exists moddatetime;

create type track as enum ('cash','build','signal');
create type item_status as enum ('live','parked','retired','done');
create type feeling as enum ('overwhelm','fear','no_conviction','other');

create table settings (
  user_id            uuid primary key references auth.users(id),
  timezone           text not null default 'Europe/Istanbul',
  morning_time       time not null default '09:00',
  evening_time       time not null default '21:00',
  review_dow         int  not null default 0 check (review_dow between 0 and 6), -- 0 = Sunday
  review_time        time not null default '18:00',
  partner_name       text,
  partner_email      text,
  forgiveness_line   text not null default 'Lost time is lost. Blaming myself won''t get it back; the next 10 minutes might.',
  updated_at         timestamptz not null default now()
);

create table items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id),
  track           track not null,
  title           text not null check (char_length(title) between 3 and 120),
  why             text,
  status          item_status not null default 'live',
  park_reason     text,
  review_on       date,
  lesson          text,
  gates           text,          -- build track: continue/kill criteria written on day 1
  cycle_ends_on   date,          -- build track: start + 42 days
  gate_decision   text check (gate_decision in ('continue','kill')),
  gate_note       text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status <> 'parked'  or (park_reason is not null and review_on is not null)),
  check (status <> 'retired' or lesson is not null)
);
create unique index one_live_item_per_track on items (user_id, track) where status = 'live';

create table plans (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id),
  item_id       uuid references items(id),
  trigger_at    timestamptz not null,
  trigger_place text,
  action        text not null,
  done_at       timestamptz,
  created_at    timestamptz not null default now()
);

create table log_entries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id),
  entry_date    date not null,
  moved_forward text not null,
  learned       text,
  first_step    text,
  item_id       uuid references items(id),
  created_at    timestamptz not null default now()
);

create table stuck_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id),
  feeling     feeling not null,
  tiny_step   text not null,
  started_at  timestamptz not null default now(),
  finished    boolean
);

create table reviews (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id),
  week_start         date not null,          -- Monday of the week reviewed
  last_priority_note text,
  evidence           text,
  woop               jsonb not null default '{}'::jsonb,  -- {cash:{wish,outcome,obstacle,plan_id}, ...}
  decisions          text,
  completed_at       timestamptz,
  unique (user_id, week_start)
);

create table push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id),
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);

create table notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id),
  kind        text not null check (kind in ('morning','evening','review','plan','stuck_timer','gate_due','park_review')),
  dedupe_key  text not null,                 -- e.g. 'morning:2026-09-26', 'plan:<id>'
  fire_at     timestamptz not null,
  title       text not null,
  body        text not null,
  url         text not null default '/',
  sent_at     timestamptz,
  error       text,
  unique (user_id, dedupe_key)
);
create index on notifications (fire_at) where sent_at is null;

create table partner_emails (
  user_id     uuid not null references auth.users(id),
  week_start  date not null,
  sent_at     timestamptz not null default now(),
  primary key (user_id, week_start)
);
```

Add RLS enable + "own rows" policies for all tables, `moddatetime` triggers for `updated_at`, and seed `settings` for existing users. Include comments in the SQL explaining **why** each constraint exists.

---

## 7. Notifications and the scheduler

### 7.1 Kinds

| Kind | When (local time) | Body |
|---|---|---|
| `morning` | `morning_time` daily | Today's first if-then plan, or "No plan for today. Take 2 minutes to write one." |
| `plan` | each plan's `trigger_at` | "If {place/time}, then {action}." Tap opens the plan with a Start 10 minutes button |
| `evening` | `evening_time` daily | "Three lines: what moved forward today?" |
| `review` | `review_dow` at `review_time` | "Weekly review. Start with last week's priority." |
| `stuck_timer` | stuck start + 10 min | "10 minutes done. Log what moved, or go another 10." |
| `gate_due` | 09:00 on `cycle_ends_on` | "Your 6-week bet reached its gate. Decide: continue or kill." |
| `park_review` | 09:00 on a parked item's `review_on` | "Parked item up for review: {title}." |

Plans and stuck timers insert their notification row at creation time. Editing a plan's time updates its unsent row.

### 7.2 `/api/tick` (the heart of the system — write it clearly and comment it well)

- `POST`, Node runtime, `maxDuration = 60`, authenticated by `Authorization: Bearer <TICK_SECRET>` compared with `crypto.timingSafeEqual`.
- Step 1, **materialise**: for each user, compute local today; insert today's `morning`, `evening`, `review` (if review day), `gate_due` and `park_review` rows with `on conflict (user_id, dedupe_key) do nothing`. This is what makes repeated ticks safe.
- Step 2, **claim**: `update notifications set sent_at = now() where id in (select id from notifications where sent_at is null and fire_at <= now() order by fire_at limit 50 for update skip locked) returning *`. Only rows this tick claimed get sent.
- Step 3, **send**: web-push to every subscription of the user. On HTTP 404/410 delete that subscription. On other errors write `error` on the row (do not retry forever).
- Step 4, **partner email**: on the review day at 21:00 local or later, if no `partner_emails` row exists for this week and `partner_email` is set, send the summary (§9.6) and insert the row.
- Skip rows whose `fire_at` is more than 2 hours in the past (e.g. after downtime): mark them sent with `error = 'stale, skipped'`. A burst of old notifications is worse than a missed one.
- Return `{materialised, sent, failed}`.

### 7.3 pg_cron (in `supabase/cron.sql`, run by the human once)

```sql
select vault.create_secret('<TICK_SECRET>', 'tick_secret');
select cron.schedule('shipped-tick', '* * * * *', $$
  select net.http_post(
    url := '<NEXT_PUBLIC_APP_URL>/api/tick',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tick_secret')),
    body := '{}'::jsonb);
$$);
```

### 7.4 Push on iOS

- `public/sw.js` service worker handles `push` (show notification) and `notificationclick` (focus or open `url`).
- `app/manifest.ts` with name "Shipped", `display: 'standalone'`, icons (generate simple PNG icons at 192 and 512).
- Push only works after the PWA is **added to the Home Screen** (iOS 16.4+). `/settings` shows install instructions when not running standalone, and an "Enable notifications" button that calls `Notification.requestPermission()` **from the tap handler** (iOS requires a user gesture), subscribes with the VAPID public key and saves the subscription via a server action.
- A "Send test notification" button in `/settings`.

---

## 8. Auth and security

- Supabase magic-link login via `@supabase/ssr`. After the owner's first login, `docs/SETUP.md` tells him to disable new signups in the Supabase dashboard.
- `proxy.ts` at the **project root** redirects unauthenticated requests to `/login`, except `/login`, `/auth/callback`, `/api/tick`, `/manifest.webmanifest`, `/sw.js` and static icons.
- `robots.ts` disallows everything.
- Secrets never in `NEXT_PUBLIC_*` except the Supabase anon key, URL and VAPID public key.

---

## 9. Screens

Mobile-first (design for a 390 px wide iPhone), usable on desktop. Server components for reads, server actions for writes, zod on every action.

### 9.1 `/` Today

- Three track slots (Cash, Build, Signal). Each shows the live item's title, or an empty slot with "Choose one". Tap to open.
- Today's if-then plans, in time order, each with **Start 10 minutes** and **Done**.
- A large, always-visible **I'm stuck** button.
- The shipped count: "142 things shipped" (total log entries). No daily or weekly targets.
- Banners, only when relevant: gate review due (blocks going live with a new build item), parked items due for review, evening log prompt after `evening_time` if no entry today, review prompt on review day.

### 9.2 `/tracks`

- Live items per track; parked list with review dates and reasons; retired list with lessons (collapsed).
- **Make live** on a parked item: if the track already has a live item, open a dialog forcing a choice: park the current one (reason + date), retire it (lesson), mark it done, or cancel.
- New build item: requires `gates` text ("Continue if… / Kill if…") and sets `cycle_ends_on = today + 42`.
- Gate review screen: shows the gates, asks continue or kill with a note. Kill → retire with lesson.

### 9.3 `/log`

- Three-field form: moved forward (required), learned, tomorrow's first step. Optional link to an item.
- List of past entries grouped by week. The weekly count is shown as a plain number, never compared with other weeks.

### 9.4 `/stuck` (freeze protocol)

1. "What's going on?" — overwhelm / fear it won't be good enough / no conviction / something else.
2. Shows the `forgiveness_line` in large type.
3. "What's the 10-minute version of the step?" (required).
4. Start → a visible 10:00 countdown on screen and a `stuck_timer` notification row at +10 min.
5. At the end: "Log it" (prefilled log entry) or "Another 10".

### 9.5 `/review` (weekly review wizard, one step per screen)

1. Last week's priority: shows last review's plans; asks "What did you do about it?" (required, any answer is fine, including "nothing").
2. Shipped this week: the week's log entries, read-only.
3. Evidence: "What did you learn or find out that changed anything?"
4. WOOP per track with a live item: wish, best outcome, main obstacle, then an if-then plan (date/time picker + action) that creates a `plans` row.
5. Decisions: promote, park or retire anything? Parked items past review date are listed here.
6. Done: marks `completed_at`.

### 9.6 Partner email (plain, short)

Subject: "Yiğit's week — {date range}". Body: whether the review was completed; number of log entries; the log entries' "moved forward" lines; live items per track; next week's plans; any gate decisions. No commentary, no scores.

### 9.7 `/settings`

Time zone, morning/evening/review times, partner name and email, forgiveness line, install instructions, enable notifications, send test notification, send test partner email.

### 9.8 Design direction

Calm, focused, grown-up. It should feel like a well-made tool, not a motivational app. Read `frontend-design` principles if available: make deliberate typography and palette choices, avoid templated defaults (identical rounded cards with soft shadows everywhere, all-caps eyebrow labels, gradient washes). One memorable element: the shipped count. Supports light and dark mode. Large tap targets. No celebratory animations beyond a brief confirmation when a log entry is saved.

---

## 10. Repository shape

```
shipped/
  proxy.ts                         PROJECT ROOT (Next 16's name for middleware)
  CLAUDE.md                        working rules for future sessions (provided by the owner)
  app/
    (app)/page.tsx                 Today
    (app)/tracks/page.tsx
    (app)/log/page.tsx
    (app)/stuck/page.tsx
    (app)/review/page.tsx
    (app)/settings/page.tsx
    login/page.tsx
    auth/callback/route.ts
    api/tick/route.ts
    manifest.ts  robots.ts
  lib/
    env.ts  time.ts  push.ts  email.ts  rules.ts
    supabase/{server,client,service}.ts
    actions/{items,plans,log,stuck,review,settings,push}.ts
    schemas.ts                     zod schemas shared by forms and actions
  public/sw.js  public/icons/
  supabase/migrations/0001_init.sql
  supabase/cron.sql
  tests/{rules,time,tick}.test.ts
  docs/
    SETUP.md  ARCHITECTURE.md  CODE_TOUR.md  GLOSSARY.md  RUNBOOK.md
    adr/0001-*.md ... 
  README.md  .env.example
```

Put business rules (one live item per track, gate blocking, plan validation) in `lib/rules.ts` as pure functions so they can be tested and read in one place.

---

## 11. Tests (`npm test`)

At minimum:

1. A fourth live item in a track is rejected (rules function, and an SQL test note explaining the unique index).
2. Parking without a reason/date and retiring without a lesson are rejected.
3. Recurring notification times are correct in `Europe/Istanbul` for a given UTC instant, including around midnight.
4. Materialising twice produces one row per dedupe key (test the pure function that builds rows and keys).
5. Stale notifications (>2 h old) are skipped, not sent.
6. Plan validation rejects vague actions (fewer than 4 words).

---

## 12. Error handling and observability

- Every server action returns `{ok: true, data} | {ok: false, message}` with a human-readable message. The UI shows the message; nothing crashes to a blank screen.
- `/api/tick` logs one JSON line per run: `{materialised, sent, failed, ms}`.
- `/settings` shows the last 10 notifications with their `sent_at` and `error` so the owner can see what the scheduler is doing.

---

## 13. The learning layer (required deliverables)

The owner will learn from this codebase. Produce all of the following as part of the build, not afterwards.

1. **ADRs** in `docs/adr/`, one per real decision, using this template: *Context · Options considered (at least 2, with trade-offs) · Decision · Consequences · What would make us revisit this.* At minimum:
   - 0001 PWA vs native iOS app
   - 0002 Next.js full-stack vs separate frontend and backend
   - 0003 Supabase/Postgres vs other databases
   - 0004 Magic link vs password vs OAuth
   - 0005 Row-level security and where the service role is allowed
   - 0006 Enforcing "one live item per track" in three layers
   - 0007 Scheduling with pg_cron vs Vercel cron vs a queue
   - 0008 Idempotent notifications (dedupe key + atomic claim)
   - 0009 Storing UTC, displaying local time
   - 0010 Server actions vs API routes
   - 0011 Web Push with VAPID
   - 0012 Testing strategy: what is tested and what is not
2. **`docs/ARCHITECTURE.md`**: the system in plain language, with a diagram, and the life of three requests traced end to end: (a) saving a log entry, (b) a plan notification firing, (c) the Sunday partner email.
3. **`docs/CODE_TOUR.md`**: an ordered reading path through the codebase (about 15 stops), each with what to look at, what it does, why it's built that way, and one question the reader should be able to answer afterwards.
4. **`docs/GLOSSARY.md`**: every technical term used in the repo, one or two sentences each (e.g. RLS, service worker, VAPID, idempotency, server action, migration, partial index).
5. **Code comments explain *why*, not *what*.** Every non-obvious decision in code links to its ADR number.
6. **`docs/SETUP.md`**: click-by-click, for a non-developer (see §14 M0).
7. **`docs/RUNBOOK.md`**: what to do when notifications stop, how to check cron, how to rotate secrets, how to unpause a Supabase free project after 7 idle days.
8. **Commit messages** in plain language: what changed and why, one milestone per commit or more.

---

## 14. Build order

Each milestone ends with a working app and passing acceptance criteria.

**M0 — Skeleton.** Next.js app, env validation, Supabase clients, migration, magic-link login, proxy, empty Today page, deploy.
`docs/SETUP.md` order: generate `TICK_SECRET` (`openssl rand -hex 32`) and VAPID keys → create Supabase project, enable `pg_cron`/`pg_net`, run the migration → create Resend account → deploy to Vercel and set env vars → log in once → disable signups → run `supabase/cron.sql` with real values → verify with `select * from cron.job;` → add to Home Screen on iPhone.
*Accept:* deployed URL requires login; the owner's data is visible only when logged in; an anon query without a session returns zero rows.

**M1 — Tracks and log.** Items with all status rules, `/tracks`, `/log`, Today's slots and shipped count.
*Accept:* the fourth-live-item dialog works; rules tests pass.

**M2 — Plans and scheduler.** Plans, notifications table, `/api/tick`, push subscription, service worker, settings.
*Accept:* a plan set 2 minutes ahead produces exactly one push on the owner's iPhone; running tick manually twice sends nothing extra.

**M3 — Freeze protocol and weekly review.** `/stuck`, `/review`, gate review, park reviews.
*Accept:* the stuck timer notification arrives after 10 minutes; completing a review creates next week's plans.

**M4 — Partner email and polish.** Resend email, test buttons, design pass, empty states.
*Accept:* test email arrives; every screen works at 390 px wide.

**M5 — Learning layer check.** Verify every deliverable in §13 exists and matches the final code.
*Accept:* every ADR matches what was built; `CODE_TOUR.md` stops point to real files and lines.

---

## 15. 2026 traps that break generated code

1. Next.js 16 renamed `middleware.ts` → `proxy.ts` (export `proxy`), at the project root, Node runtime only.
2. `cookies()`, `headers()`, `params` and `searchParams` are async — await them.
3. Use `@supabase/ssr` with only `getAll()`/`setAll()` cookie methods. Never `@supabase/auth-helpers-nextjs`.
4. Turbopack is the default; don't add a custom webpack config. `next lint` is gone.
5. Vercel Hobby cron runs at most once a day, which is why scheduling lives in `pg_cron`.
6. Vercel Hobby is non-commercial only.
7. Supabase free projects pause after 7 days idle; the scheduler traffic usually prevents this, but document it.
8. iOS Web Push works only for Home Screen web apps and only after a user-gesture permission request.
9. `pg_cron` must read the secret from Vault, never hardcode it in SQL.

---

## 16. Phase 2 (do not build now)

- Plan-quality coach: an LLM reviews if-then plans and pushes back on vague ones.
- Export of ADR-style notes for the build bet.
- Optional Turkish UI.
