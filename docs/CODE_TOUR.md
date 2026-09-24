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

*(Stops 11+ are added as M1–M4 land: tracks and the three-layer rule, the log, the scheduler, push, stuck, review, email, tests.)*
