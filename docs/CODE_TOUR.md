# Code tour

An ordered reading path through the codebase. Each stop says **what to look at**, **what it does**, **why it's built that way**, and **one question you should be able to answer afterwards**. Read in order: later stops assume earlier ones. Budget about 20 minutes per stop.

*This tour grows with each milestone. M5 checks that every stop points at real files and lines.*

---

### Stop 1: The data model
**Look at:** `supabase/migrations/0001_init.sql`, sections 2–3 (types and tables).
**What it does:** defines the nine tables and the rules the data itself must obey.
**Why this way:** a CHECK constraint or unique index holds no matter which code path writes the data. The comments explain *why* each constraint exists.
**Question:** why does `parked_needs_reason_and_date` write `park_reason is not null` explicitly, when `park_reason ~ '\S'` would seem enough?

### Stop 2: The partial unique index
**Look at:** `supabase/migrations/0001_init.sql`, the line `create unique index one_live_item_per_track …`
**What it does:** makes "at most one live item per track" impossible to violate.
**Why this way:** the `where status = 'live'` part makes it *partial*, so parked and retired items don't count. ADR 0006 explains why the same rule also lives in the server and the UI.
**Question:** what error code does Postgres raise when you try to make a second item live, and where would you see it?

### Stop 3: Who may see what
**Look at:** `supabase/migrations/0001_init.sql`, section 7 (RLS policies and grants). Then ADR 0005.
**What it does:** two layers. Grants say which *role* may touch a table; RLS policies say which *rows*.
**Why this way:** the browser holds a public key and can talk to the database directly, so the database itself must refuse other people's rows.
**Question:** a logged-out request asks for `select * from items`. Which layer stops it, and what does it get back?

### Stop 4: The business rules
**Look at:** `lib/rules.ts`, then `tests/rules.test.ts`.
**What it does:** the framework's rules as *pure functions*: data in, `{ok}` or `{ok:false, message}` out.
**Why this way:** pure functions are the easiest code to read and test. Server actions and the UI call the same functions, so the rules are written once.
**Question:** why does `checkStatusChange` refuse to *retire* a bet that has reached its gate, when retiring is exactly what "kill" does?

### Stop 5: Time zones
**Look at:** `lib/time.ts`, then `tests/time.test.ts` ("around midnight").
**What it does:** turns "09:00 on 26 Sep in Istanbul" into `2026-09-26T06:00:00Z`, and back.
**Why this way:** ADR 0009. Instants are stored in UTC; wall-clock ideas are converted at the last moment.
**Question:** at 22:30 UTC on Friday, what is "today" for a user in Istanbul, and what would a naive `new Date().toISOString().slice(0,10)` say?

### Stop 6: Environment variables
**Look at:** `lib/env.ts` and `instrumentation.ts`.
**What it does:** checks every setting when the server starts, and names anything missing along with where to get it.
**Why this way:** a clear message at boot beats a confusing crash on the first request. "Feature" variables only warn, so the app runs while you set things up.
**Question:** why does `lib/supabase/client.ts` read `process.env.NEXT_PUBLIC_SUPABASE_URL` directly instead of importing `publicEnv` from `lib/env.ts`?

### Stop 7: Three Supabase clients
**Look at:** `lib/supabase/server.ts`, `client.ts`, `service.ts`.
**What it does:** three ways to talk to the database: as you on the server, as you in the browser, and as the scheduler (bypassing RLS).
**Why this way:** spec rule 8. `service.ts` starts with `import "server-only"`, and `tests/boundaries.test.ts` fails if anything but the scheduler imports it.
**Question:** why is `getSession()` not trusted on the server, while `getClaims()` is?

### Stop 8: The gate
**Look at:** `proxy.ts`.
**What it does:** runs before every request, refreshes the login cookie, and redirects logged-out visitors to `/login?next=…`.
**Why this way:** one place to guard every page. Pages check again anyway (defense in depth), and RLS is the final guard.
**Question:** why must `/manifest.webmanifest` and `/sw.js` be reachable without logging in?

### Stop 9: Logging in
**Look at:** `app/login/LoginForm.tsx` → `lib/actions/auth.ts` → `app/auth/callback/route.ts`. Then ADR 0004.
**What it does:** one email carries a link *and* a code; either one gets you in.
**Why this way:** an iPhone Home Screen app has its own cookies, separate from Safari, and links from Mail open in Safari. Typing the code works everywhere.
**Question:** what is an "open redirect", and which function prevents it here?

### Stop 10: The logged-in shell
**Look at:** `app/(app)/layout.tsx`, `components/Nav.tsx`, `app/(app)/page.tsx`.
**What it does:** every logged-in page shares this layout (bottom tab bar, safe-area padding). Today reads your settings row through RLS.
**Why this way:** the `(app)` *route group* shares a layout without adding to the URL.
**Question:** Today's query has no `where user_id = …`. Why does it still return only your row?

### Stop 11: "Who is asking, and what is their today?"
**Look at:** `lib/viewer.ts`, then `lib/actions/result.ts` and `lib/db-errors.ts`.
**What it does:** every page and action starts from the same context (a client acting as you, your settings, *your* today) and ends with the same result shape.
**Why this way:** one place computes "today" in your time zone, so no screen accidentally uses the server's clock. One result shape means the UI always knows how to show an error.
**Question:** why do server actions call `findViewer()` (which returns null) while pages call `getViewer()` (which redirects)?

### Stop 12: The three-layer rule, the middle layer
**Look at:** `lib/actions/items.ts`, especially `makeRoom()` and `makeItemLive()`. Then ADR 0006.
**What it does:** before a new item goes live, the current live item in that track is parked, retired or finished, *in that order*, and every step is checked against `lib/rules.ts` first.
**Why this way:** demote first, then promote, so there's never a moment with two live items. And if a race slips through anyway, the database's index answers `23505`, which `dbFailure` turns into a sentence.
**Question:** the current item is demoted and then the promotion fails (network drop). What state is the track in, and why is that acceptable?

### Stop 13: The forced dialog, the UI layer
**Look at:** `app/(app)/tracks/page.tsx` (the Server Component: reads items, works out the "occupant"), then `app/(app)/tracks/ItemControls.tsx` and `components/ResolutionFields.tsx` (Client Components: sheets and forms).
**What it does:** "Make live" on a parked item opens a sheet. If the track is occupied, you must choose park (reason + date), retire (lesson) or done before you can submit. If the occupant is a bet past its gate, the only option is the gate review.
**Why this way:** the page decides *what* to show on the server, where the data is. The interactive bits are small Client Components. `components/Sheet.tsx` uses the browser's native `<dialog>` for focus and Escape handling.
**Question:** the UI already prevents a second live item. Name two ways a second-live request could still reach the server.

### Stop 14: The log and the count
**Look at:** `lib/actions/log.ts`, `app/(app)/log/page.tsx`, and the Today header in `app/(app)/page.tsx`. Then ARCHITECTURE.md → "(a) Saving a log entry".
**What it does:** three lines a day, grouped by week with a plain count; Today shows the total as its one big number.
**Why this way:** spec §1: the only number shown prominently is the total, which only goes up. The database backs that promise: users have no DELETE grant.
**Question:** where does `entry_date` come from, and what would go wrong if it came from `new Date().toISOString().slice(0, 10)`?

### Stop 15: The database self-test
**Look at:** `supabase/tests/selftest.sql`, then RUNBOOK → "Check the rules in SQL".
**What it does:** proves 22 database-level rules against the real database, acting as two users, a logged-out visitor and the scheduler, then undoes itself.
**Why this way:** unit tests (`tests/`) never touch the database (ADR 0012), so this is how the SQL half of the rules is checked. The trick: an error raised at the end of a `do $$` block rolls back everything the block did.
**Question:** check 10 tries to insert a row with someone else's `user_id`. Which part of the migration refuses it, and with which error code?

### Stop 16: Notifications as pure decisions
**Look at:** `lib/schedule.ts`, then `tests/tick.test.ts`.
**What it does:** decides which reminders should exist today (`buildDailyNotifications`), what they say, their dedupe keys, whether a claimed one is too late (`partitionStale`), and whether it should still go out (`skipReason`).
**Why this way:** these are the parts most likely to be subtly wrong (time zones, midnight, keys), so they're pure and tested. The route that uses them stays thin.
**Question:** why is the date part of the key `gate_due:<item>:<date>`, when the item id alone seems unique enough?

### Stop 17: The heart: `/api/tick`
**Look at:** `app/api/tick/route.ts`, top to bottom. Then `claim_due_notifications` in the migration. Then ADRs 0007 and 0008.
**What it does:** every minute: authenticate the caller, materialise, claim, skip what's stale or obsolete, send, record, log one JSON line.
**Why this way:** each step is safe to repeat, so pg_cron can call it as often as it likes, and you can `curl` it by hand. It's the only file that uses the service-role key (spec rule 8).
**Question:** a tick claims 10 notifications and then crashes before sending any. What happens to those 10, and why is that the intended behaviour?

### Stop 18: Push, from the button to the buzz
**Look at:** `app/(app)/settings/Notifications.tsx` (subscribing) → `lib/actions/push.ts` (saving) → `lib/push.ts` (sending) → `public/sw.js` (showing). Then ADR 0011.
**What it does:** turns "Enable notifications" into a stored subscription, and a claimed row into a notification on the lock screen.
**Why this way:** iOS rules shape it: the permission prompt must be the first `await` in the tap handler, push only works in the Home Screen app, and every push must show a notification.
**Question:** why does `enable()` call `Notification.requestPermission()` before anything else, even before `navigator.serviceWorker.ready`?

### Stop 19: Plans and the 10-minute timer
**Look at:** `lib/actions/plans.ts`, `components/PlanControls.tsx`, `app/(app)/plans/[id]/`, `components/Countdown.tsx`.
**What it does:** a plan writes its own reminder row when it's saved. Editing its time moves that row while it's unsent. "Start 10 minutes" schedules a "10 minutes done" push and shows a countdown.
**Why this way:** the countdown computes "end minus now" instead of ticking down, so it's right after the phone sleeps, and the push arrives even if the app is closed.
**Question:** you edit a plan's time *after* its reminder went out. Why doesn't a new reminder get scheduled, and which database rule would refuse it anyway?

*(Stops 20+ are added as M3–M4 land: stuck, review, email.)*
