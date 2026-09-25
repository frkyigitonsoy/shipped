# ADR 0005: Row-level security everywhere; the service role only in the scheduler

**Status:** Accepted · **Date:** 2026-09-25

## Context

With Supabase, the database has a public HTTP API. Anyone who has the project URL and the **publishable key** (both are shipped to every browser on purpose) can send it queries. So the question is not "can the internet reach the database?" (it can) but "what is each request allowed to do?".

Postgres answers that in two layers, and both matter:

1. **Grants**: may this *role* use this table at all? Every request runs as a database role: `anon` (no login), `authenticated` (logged in), or `service_role` (the secret key).
2. **Row-level security (RLS)**: of the rows in the table, which may this request see or change? A **policy** is a rule attached to a table, e.g. "a row is visible if its `user_id` equals the id in your login token".

Then there's the **service role** (Supabase's *secret key*): it bypasses RLS entirely. Something has to act for *all* users (the scheduler sends everyone's reminders), but whatever holds that key can read and write everything.

Spec rules 7 and 8: every table has `user_id` and RLS, even with one user; the service-role key is used only by the scheduler route.

## Options considered

**A. No RLS; the server does all queries with the service role and filters by user in code.**
- Plus: one familiar model (like a classic backend with a database password).
- Minus: every query must remember `where user_id = …`, and one forgotten filter leaks data. The browser can never talk to the database directly. The most powerful key sits in every code path.

**B. RLS on every table + the user's own session for everything the user does; the service role only where no user exists (chosen).**
- Plus: the database enforces "your rows only", whoever writes the query and whatever bug it has. Server actions and pages run *as the user*, so a mistake there can't reach other users' data. The secret key is confined to one file.
- Minus: you must write policies (and get them right); some operations need a Postgres function (the atomic claim); debugging "why do I see zero rows?" means thinking about RLS.

**C. RLS, but lean on Supabase's defaults for grants.**
- Minus: in mid-2026 Supabase changed the default so new tables get **no** grants for API roles. Relying on defaults means the app either doesn't work or works by accident. Write it down.

## Decision

Option B, in `supabase/migrations/0001_init.sql`:

- **Grants.** `anon` gets **nothing** on any table: every data page requires login, so a request without a session is refused outright with "permission denied". That's stricter than the spec's acceptance wording ("an anon query returns zero rows"): anon can't even ask. `authenticated` gets select/insert/update but **no delete**, except on its own push subscriptions (spec rule 6 becomes a database fact). `service_role` gets everything it needs.
- **RLS.** Enabled on all nine tables. Seven have one policy, `"own rows"`: `for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)`. `using` filters what you can see and update. `with check` rejects inserts and updates that would create a row for someone else. `(select auth.uid())` is evaluated once per query, not per row (performance).
- **The scheduler's own tables are narrower.** On `notifications`, users may read, insert only plan/timer reminders, and edit only *unsent* rows (and only `fire_at`, `title`, `body`, `url`, via a column-level grant). On `partner_emails`, they may only read. Otherwise a user could reset `sent_at` and receive the same notification twice.
- **Push endpoints are allowlisted** to Apple/Google/Mozilla/Microsoft push hosts. The scheduler POSTs to whatever URL is stored there, so an arbitrary URL would let a user make our server call any address (SSRF: server-side request forgery).
- **Foreign keys don't respect RLS**, so plans and log entries point at items with a *composite* key `(item_id, user_id)`, which makes linking to another user's item impossible (ADR 0014).
- **Functions.** `claim_due_notifications()` is executable only by `service_role`. `handle_new_user()` (the signup trigger) by nobody. Functions in `public` are callable through the API by default, so each one is explicitly revoked.
- **The service role** lives in `lib/supabase/service.ts`, which starts with `import "server-only"` (the build fails if browser code imports it). `tests/boundaries.test.ts` fails if any file other than `app/api/tick/route.ts` imports it.

Where each key is used:

| Code | Key | Runs as | RLS |
|---|---|---|---|
| Pages, server actions (`lib/supabase/server.ts`) | publishable + the user's session cookie | `authenticated` | yes |
| Browser (`lib/supabase/client.ts`) | publishable + session | `authenticated` | yes (the file exists, but nothing imports it today: reads and writes go through Server Components and server actions, ADR 0010) |
| `proxy.ts` | publishable, only to verify and refresh the login session (`getClaims()`); it queries no tables | — | — |
| `/api/tick` (`lib/supabase/service.ts`) | **secret** | `service_role` | bypassed |

## Consequences

- "Send test notification" and "Send test partner email" in `/settings` run *as the user* (their own subscriptions and data, via RLS) and don't need the secret key.
- If a query returns nothing unexpectedly, the first suspect is RLS (are you logged in? is `user_id` set?). Next is grants (a "permission denied" error).
- `docs/RUNBOOK.md` has SQL to verify all this against the live database: anon is refused, and a user sees only their own rows.

## What would make us revisit this

- A second person uses the app and needs to *share* data (an accountability partner who can view your log). That needs new policies ("rows shared with me"), not a relaxed one.
- The scheduler needs to run somewhere without the secret key (e.g. inside Postgres entirely, as `security definer` functions).
