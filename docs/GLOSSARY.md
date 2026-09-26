# Glossary

Every technical term used in this repo, in one or two sentences. Alphabetical. When a term first appears in code or docs, it should be here.

---

**Accountability partner.** The one person who gets a short, plain summary of your week by email on review day from 21:00, whether or not you did the review (`settings.partner_name`, `settings.partner_email`; spec §1.7).

**ActionResult.** The one shape every server action returns: `{ ok: true, data }` or `{ ok: false, message }` (`lib/actions/result.ts`). Actions never throw at the UI, and the UI shows `message` as-is, so every message is written for a human. ADR 0010.

**ADR (Architecture Decision Record).** A short document recording one real decision: context, options, choice, consequences, and what would make us change our minds. See `docs/adr/`.

**AI budget.** `MAX_AI_USD_PER_DAY` (default $1): before every AI or speech-to-text call, today's spend in `ai_calls` is summed; at the ceiling the call is skipped and the feature falls back to the manual way until your local midnight.

**AI call log (ai_calls).** One row per call to a model or to speech-to-text: feature, model, tokens or audio seconds, cost in dollars, time taken, ok or the error. The daily budget sums it; Settings → AI shows it.

**Anon key / publishable key.** The Supabase key that is *meant* to be public: it's shipped to the browser. It identifies the project, not a user. Row-level security decides what each request may see. Supabase now calls it the *publishable key* (`sb_publishable_…`); we keep the spec's variable name `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

**apple-touch-icon.** The icon iOS uses when you add a site to the Home Screen (it ignores the manifest's icons when this exists). Ours is `public/icons/apple-touch-icon.png`, 180×180.

**App Router.** Next.js's way of mapping folders to URLs: `app/(app)/log/page.tsx` is the page at `/log`. Folders in parentheses, like `app/(app)/`, group files without adding to the URL.

**as const / satisfies / discriminated union (TypeScript).** `as const` keeps literal values exact (`TRACKS` stays exactly those three strings, not "any string"). `satisfies T` checks that a value fits a type without changing the value's own inferred type. A discriminated union is a type that is one of several shapes, told apart by one field: `ActionResult` by `ok`, `resolutionSchema` by `kind`.

**Atomic.** All-or-nothing, with no in-between state visible to anyone else. The notification claim is atomic: finding a row and marking it sent happen as one indivisible step.

**Atomic claim.** Our pattern for "send at most once": one SQL statement selects due notifications, locks them and stamps `sent_at`, and returns them. Only the process that claimed a row sends it. ADR 0008.

**Authorization header / Bearer token.** The `Authorization` HTTP header is how a request carries its credentials. `Bearer <token>` means "whoever bears this token may pass". pg_cron sends `Authorization: Bearer <TICK_SECRET>`, and `/api/tick` compares it with its own copy of the secret.

**Block (focused block).** A timed stretch of work on one track's live item: 25, 50 or 90 minutes. Finishing marks it completed (it counts for the ramp); stopping early saves it without judgement. A push arrives when the time is up.

**Build.** `next build` turns the source code into optimised files ready to serve; Vercel runs it on every deploy. "The build fails" means this step stops with an error, e.g. when a `server-only` file is imported into browser code.

**Capture.** Saying (or typing) what's on your mind, which Shipped turns into proposals to accept one by one. Audio is transcribed in memory and never stored (ADR 0018).

**CDN / caching (`Cache-Control`).** A CDN (content delivery network) keeps copies of responses close to users to serve them faster. The `Cache-Control` header tells it (and the browser) what it may keep. Responses that set login cookies are marked "don't cache" (`proxy.ts`), and `/sw.js` is sent with `no-cache` (`next.config.ts`) so phones always get the latest worker.

**CHECK constraint.** A rule attached to a table column or row that Postgres enforces on every insert and update, e.g. `check (review_dow between 0 and 6)`. A CHECK passes if its expression is true *or NULL*, which is why ours spell out `is not null`.

**Claims (JWT claims) / signature.** Claims are the facts written inside a JWT, such as `sub` (your user id), `email` and `exp` (when it expires). A *signature* is a value made with a private key that anyone with the matching public key can check: it proves who issued the token and that nobody changed it. `supabase.auth.getClaims()` checks the signature before returning the claims (`proxy.ts`, `lib/supabase/server.ts`), so a forged cookie can't pass; `getSession()` only reads the cookie without checking it. (Not to be confused with the notification *atomic claim*.)

**Client Component.** A React component that also runs in the browser (marked with `'use client'` at the top of the file). Needed for anything interactive: buttons with `onClick`, timers, reading `navigator`.

**Cold start.** The extra delay when a server function hasn't run recently and the host has to start a fresh copy of it. That's why the cron job waits up to 30 s (`timeout_milliseconds := 30000`) instead of pg_net's 5 s default.

**Column-level grant.** A grant limited to certain columns. `grant update (fire_at, title, body, url) on notifications to authenticated` lets users move an unsent reminder but never touch `sent_at` or `error`.

**Compose step.** The part of the scheduler (v2) that writes AI wording for the next few morning, plan and evening notifications, a few minutes before they're due. Sending never waits for it (ADR 0021).

**Composite foreign key.** A foreign key made of two columns, e.g. `(item_id, user_id) references items (id, user_id)`: the referenced row must match *both*. We use it so a plan can only point at an item owned by the same user.

**Context pack.** The compact picture of your current state given to the model with a request: tracks, live items and their next steps, the week's plans, the last 7 days of log lines. Ids and short texts only; never emails, devices or secrets.

**Cookie.** A small named value a website asks the browser to store and send back with every request to that site. Your login lives in cookies: `proxy.ts` and `lib/supabase/server.ts` read them, and `proxy.ts` writes refreshed ones back. On iPhone, a Home Screen app has its own cookie storage, separate from Safari's, which is why login uses a typed code (ADR 0004).

**Copilot (review copilot).** The draft of your week on step 1 of the review: a summary, patterns (after about two weeks of data), notes on next week's plans, a ramp note and a partner email. Every number in it comes from code (ADR 0020).

**Cron / cron expression.** A schedule written as five fields (minute, hour, day of month, month, weekday). `* * * * *` means "every minute".

**CSS variable / `@theme` / PostCSS.** A CSS variable (custom property) is a named value like `--paper: #f6f3ec` that other CSS reads with `var(--paper)`. `app/globals.css` redefines them for dark mode, and Tailwind's `@theme` turns them into classes like `bg-paper`. PostCSS is the CSS-processing step Tailwind v4 plugs into (`postcss.config.mjs`).

**CTE (common table expression).** A named sub-query at the start of a SQL statement: `with due as (select …) update … from due`. `as materialized` forces Postgres to run it exactly once, as written.

**curl.** A command-line tool that sends HTTP requests. The RUNBOOK uses it to run `/api/tick` by hand; SETUP uses it to check that `/manifest.webmanifest` answers 200.

**date-fns-tz / Intl / ISO 8601.** `date-fns` is a small date library and `date-fns-tz` adds time zones: `lib/time.ts` uses `fromZonedTime` (local → UTC) and `formatInTimeZone` (UTC → local text). `Intl` is JavaScript's built-in internationalisation API, used to check that a zone name exists and to list all zones in Settings. ISO 8601 is the standard text form of an instant, e.g. `2026-09-26T06:00:00.000Z` (`Z` = UTC).

**Dedupe key.** A string that names one logical notification, e.g. `morning:2026-09-26` or `plan:<id>`. The database allows each (user, key) pair only once, so creating the same notification twice is harmless. ADR 0008.

**Defense in depth.** Protecting something with several independent layers, so a failure in one is caught by another. "One live item per track" is enforced in the UI, the server and the database. ADR 0006.

**Deploy.** Uploading a version of the app to the hosting provider (Vercel) so it's live at its URL.

**Deployment Protection (Vercel).** Vercel can put a login in front of deployments. By default it protects each deployment's own URL but not the production domain, which is why pg_cron must call the production domain.

**Distress guard.** In the stuck coach: a Turkish/English phrase check in code, plus the model's own flag. If your words sound heavier than a stuck task, you get a short, warm note and 112 for immediate danger instead of task options.

**DST (daylight saving time).** Moving clocks forward in spring and back in autumn. Turkey doesn't do it (Istanbul is UTC+3 all year), but the code handles it for zones that do.

**Dynamic route (`[id]`).** A folder name in square brackets matches any value in that part of the URL: `app/(app)/plans/[id]/page.tsx` serves `/plans/3f2a…`, and the page reads `id` from `params`.

**Enum (enumerated type).** A database type with a fixed list of allowed values, e.g. `track` is one of `cash`, `build`, `signal`. Typos are rejected.

**Environment drift.** The same code behaving differently in two places because their settings differ, e.g. `.env.local` and Vercel holding different values. Shipped avoids it with one direction of copying: edit `.env.local`, then `npm run vercel-env` copies it to Vercel (ADR 0013). `vercel env pull` can't go the other way here: production values are sensitive, so a pull writes `[SENSITIVE]` instead of each secret (RUNBOOK → Keeping local env in sync).

**Environment variable.** A named setting given to a program from outside its code (`TICK_SECRET=…`). Secrets live in environment variables so they never appear in the repository. Locally they're in `.env.local`; on Vercel they're set in the project settings.

**Error boundary.** A React component that catches errors thrown while rendering the pages inside it and shows a fallback instead of a blank screen. Ours is `app/(app)/error.tsx`.

**Evidence Over Eureka.** The owner's personal operating framework that Shipped runs: three tracks with one live item each, if-then plans, the shipped log, the freeze protocol, a weekly review with WOOP, 6-week bets and a weekly partner email (spec §1). The name says it: decide from what happened, not from the exciting idea of the moment.

**Extension (Postgres).** An add-on package of database features, installed with `create extension`. We use `pg_cron`, `pg_net`, `supabase_vault` and `moddatetime`, each in its own schema rather than `public`, so the API doesn't expose them. `moddatetime` provides a trigger function that sets a timestamp column to now() on every UPDATE; ours keeps `items.updated_at` and `settings.updated_at` current.

**Floor / target.** The ramp's daily numbers of completed blocks, per level (level 1: floor 2, target 4). A weekday that reaches the floor gets a quiet ✓; nothing is shown when it doesn't.

**Forced dialog (resolution).** The choice the UI makes you take before a second item can go live in a track: park, retire or mark done the current one. The choice reaches the server as a `resolution` (tied to the id of the item you saw), and `makeRoom()` demotes the current item before promoting the new one. ADR 0006.

**Force push / rewriting history.** Replacing commits that are already on a remote with changed versions, e.g. the same commits with a corrected author email. Each rewritten commit gets a new hash, so GitHub has to be told to accept the replacement: `git push --force-with-lease`, which refuses if anyone else pushed in the meantime. Fine for a repo only you use; avoid it on shared branches.

**Foreign key.** A column whose value must match a row in another table (`plans.item_id` must be a real `items.id`). Postgres checks it on every write.

**Forgiveness line.** A sentence you write for yourself (in Settings) and read in large type when you press "I'm stuck". The default: "Lost time is lost. Blaming myself won't get it back; the next 10 minutes might."

**FormData.** The browser's representation of a submitted form: field names and their values. Server actions called by a form receive it; `formToObject()` in `lib/schemas.ts` turns it into a plain object for zod to check.

**FOR UPDATE SKIP LOCKED.** SQL that locks the rows a query selects (`for update`) and skips rows another transaction has already locked (`skip locked`) instead of waiting. It's the core of the atomic claim.

**Freeze protocol.** The "I'm stuck" flow: name the feeling, read your forgiveness line, shrink the step to 10 minutes, start a timer. `/stuck`.

**Gate review / 6-week bet.** A build-track item is a bet with a fixed length (42 days). On day one you write its gates ("Continue if… / Kill if…"). On the gate date you must decide, continue or kill, before anything else can take the build slot.

**Git / commit / .gitignore.** Git records the project's history; a commit is one saved snapshot with a message. `.gitignore` lists files Git must never record: `.env.local`, `supabase/cron.local.sql`, `.next/`, `node_modules/`.

**GitHub / remote.** GitHub stores copies of Git repositories online. A *remote* is such a copy that your local repository sends commits to with `git push`. Shipped's is the private repo `shipped`, kept as an off-machine backup and not connected to Vercel (ADR 0013).

**Grant.** Permission for a database *role* to use a table or function at all (`grant select on items to authenticated`). Checked *before* row-level security.

**Hash (SHA-256).** A function that turns any input into a fixed-length fingerprint (32 bytes for SHA-256); the same input always gives the same hash. `/api/tick` hashes the received header and the expected one, so they have the same length before `timingSafeEqual` compares them.

**Hook (React).** A function whose name starts with `use` that a Client Component calls to get React features: `useState` (remember a value), `useEffect` (run code after rendering, e.g. start the countdown), `useRef` (hold a value or element without re-rendering), `useTransition` (a `pending` flag while an action runs), `useActionState`, `useFormStatus` and `useId`. Hooks are called at the top level of a component, never inside an `if` or a loop.

**HTTP status code.** The three-digit number a server answers with: 200 OK; 401 not authorized (e.g. a wrong tick secret); 403 forbidden; 404 not found and 410 gone (for push: the subscription no longer exists, so we delete it); 429 too many requests (a rate limit); 5xx the server failed. `lib/email.ts` treats 429 and 5xx as worth retrying.

**Hydration.** The browser taking over server-rendered HTML and making it interactive. If the browser would render something different from the server (e.g. the current time), React warns about a "hydration mismatch". That's why the countdown only shows real numbers once it's in the browser.

**IANA time zone.** A standard name for a region's clock rules, like `Europe/Istanbul` or `America/New_York`. Better than "UTC+3", because it knows the history and DST rules.

**Idempotency key.** A unique label sent with a request so that repeating it has no extra effect. Resend sends an email only once per key within 24 hours; we use `partner-email/<user>/<week>`.

**Idempotent.** Doing it twice has the same effect as doing it once. Our scheduler is idempotent: running `/api/tick` twice in a row never creates or sends anything extra.

**If-then plan.** "If <time> [<place>], then I <action>." A plan needs a trigger time and a concrete action of at least four words (rule 3). Saving one also writes its reminder row (kind `plan`, key `plan:<id>`), which fires at the trigger time (`lib/plans.ts`).

**Index.** A lookup structure that lets the database find rows without scanning the whole table, like a book's index. Some indexes are also rules (a *unique* index).

**Instant / wall-clock time.** An *instant* is one point in time, the same everywhere: stored as `timestamptz`, handled as a JavaScript `Date`. A *wall-clock time* ("09:00", "Sunday", "today") only becomes an instant once you know the time zone. `lib/time.ts` keeps them apart (`Date` vs `LocalDate`/`LocalTime`). ADR 0009.

**Instrumentation (`instrumentation.ts`).** A file whose `register()` Next.js runs once when a server starts, before any request. Ours calls `checkEnvAtBoot()`, so a missing core setting fails loudly with its name instead of as a confusing error later.

**JSONB.** Postgres's binary JSON column type: a whole JSON object in one column. `reviews.woop` holds the WOOP answers per track, e.g. `{cash: {wish, outcome, obstacle, plan_id}}`.

**JWT (JSON Web Token).** A signed token saying who you are (your user id, expiry). Supabase stores it in a cookie after login; the database reads your id from it with `auth.uid()`.

**Layout (Next.js).** A `layout.tsx` file wraps every page in its folder and below, and stays in place while you move between those pages. `app/layout.tsx` sets `<html>`, fonts and the Home Screen tags; `app/(app)/layout.tsx` adds the tab bar and a login check to every logged-in page.

**Magic link.** Logging in by clicking a one-time link sent to your email, with no password. Our email also contains a 6-digit code for the iPhone Home Screen app. ADR 0004.

**Manifest (web app manifest).** A small JSON file (`/manifest.webmanifest`, generated from `app/manifest.ts`) telling the browser the app's name, icons and that it should open full-screen when added to the Home Screen.

**Maskable icon.** An icon whose artwork sits inside a central safe zone, so Android can crop it into a circle or rounded square without cutting anything off. Ours is `public/icons/icon-maskable-512.png`, listed in the manifest. (iOS uses the apple-touch-icon instead.)

**Materialise.** Turn a rule ("a morning prompt every day at 09:00") into a concrete row ("morning:2026-09-26, fire at 06:00 UTC"). The scheduler does this every minute for "today".

**Metadata route.** A specially named file in `app/` (`manifest.ts`, `robots.ts`) whose function returns data that Next.js serves as a file: `/manifest.webmanifest`, `/robots.txt`.

**Migration.** A SQL file that changes the database schema. Each one is applied once, in number order. Ours are in `supabase/migrations/`: `0001_init.sql` (the whole initial schema) and `0002_partner_email_error.sql` (adds `partner_emails.error`). You don't edit an applied migration; you add a new one, which is exactly why 0002 is its own file.

**Milestone (M0–M5).** The numbered stages the build spec builds the app in: M0 skeleton (database, login, deploy), M1 tracks and log, M2 plans and scheduler, M3 freeze protocol and reviews, M4 partner email and polish, M5 checking the learning docs against the code.

**Next.js.** A React framework for building full websites: pages, server code and routing in one project. We use version 16. ADR 0002.

**`NEXT_PUBLIC_` prefix.** Next.js copies environment variables with this prefix into the browser bundle. Anything secret must *not* have it.

**npm / npx / dependency.** npm installs the packages (dependencies) listed in `package.json` into `node_modules/` and runs the project's scripts (`npm test`, `npm run check`). `dependencies` ship with the app; `devDependencies` are only for building and testing. `npx` runs a package's command without installing it permanently (`npx vercel@latest deploy --prod`).

**OAuth / CORS.** OAuth is the standard behind "Sign in with Google/Apple": another service vouches for who you are (considered and rejected in ADR 0004). CORS (cross-origin resource sharing) is the browser's rules for when a page on one origin may call an API on another; a separate frontend and backend would need it, one Next.js app on one origin doesn't (ADR 0002).

**ON CONFLICT DO NOTHING / upsert.** `insert … on conflict (columns) do nothing` quietly skips a row that would break a unique rule instead of raising an error; an *upsert* (`on conflict … do update`) updates the existing row instead. In supabase-js, `.upsert(rows, { onConflict, ignoreDuplicates: true })` means "do nothing": that's how `/api/tick` creates each reminder exactly once and claims each week's partner email (`.select()` afterwards returns only rows actually inserted). A plain `.upsert(row, { onConflict })` means "update": how a device that subscribes again replaces its keys. ADR 0008.

**Open redirect.** A bug where a link like `/login?next=https://evil.example` sends you to another site after a real login. `lib/safe-next.ts` only allows paths on our own site.

**Origin.** The scheme, host and port of a URL (`https://shipped-xxxx.vercel.app`); browsers keep sites apart by origin. `safeNext()` only allows redirects that stay on our origin, and Next.js only accepts server-action POSTs from our own origin, which blocks cross-site form posts (CSRF).

**OTP (one-time password).** A short code that works once, like the 6-digit login code in our email.

**Outbox.** A table of messages waiting to go out. Every notification is first a row in `notifications`, and the scheduler sends from there; `sent_at` doubles as the "claimed" flag. ADR 0008.

**Partial index.** An index that only includes rows matching a condition (`where status = 'live'`). A *partial unique index* makes values unique only among those rows. That's how we allow many parked items per track but one live one.

**pg_cron.** A Postgres extension that runs SQL on a schedule inside the database. Ours calls `/api/tick` every minute. ADR 0007.

**pg_net.** A Postgres extension that lets SQL make HTTP requests (`net.http_post`). It's how pg_cron reaches our app.

**PKCE.** A login safety check: the browser that asks for a login keeps a secret, and a PKCE link (`?code=…`, Supabase's default) only works in that same browser. Our email template sends a `token_hash` link instead, which works in any browser (`app/auth/callback/route.ts`). On the iPhone, even that link logs Safari in, not the Home Screen app, because the two keep separate cookies. That's why the email also carries a code you type (ADR 0004).

**PL/pgSQL.** Postgres's built-in procedural language, with variables, if/else, loops and exception handling. `handle_new_user()` and `supabase/tests/selftest.sql` are written in it; `claim_due_notifications()` is plain SQL.

**Policy (RLS policy).** A rule attached to a table saying which rows a database role may see or change, e.g. `using ((select auth.uid()) = user_id)`.

**Postgres error code (SQLSTATE).** A five-character code Postgres attaches to every error: `23505` unique violation, `23514` CHECK violation, `23503` foreign-key violation, `42501` insufficient privilege (e.g. no grant). `lib/db-errors.ts` turns these into sentences.

**Postgres (PostgreSQL).** The open-source relational database underneath Supabase: tables, SQL, constraints, transactions.

**PostgREST.** The server Supabase runs in front of Postgres (the "auto-generated API"). A call like `supabase.from("log_entries").insert(…)` sends it an HTTPS request; PostgREST turns that into SQL and runs it as the caller's database role (`anon` or `authenticated`), so grants and RLS apply. Its errors carry the Postgres error code, which `lib/db-errors.ts` turns into sentences.

**Preview deployment.** A deployment of an unfinished change at its own URL, separate from production, so you can try it first. Vercel makes one per pushed branch once GitHub is connected. Planned for v2, with its own Supabase project (ADR 0013).

**Primary key.** The column(s) that uniquely identify each row; Postgres refuses a second row with the same value, and the value can never be NULL. Most tables use `id uuid primary key`. `settings` uses `user_id` (one settings row per user), and `partner_emails` uses `(user_id, week_start)`, which makes "one partner email per user per week" a database rule. ADR 0008.

**Production domain.** The project's permanent public address (`https://<project>.vercel.app`). Each `vercel deploy` also gets its own long URL, which is login-protected by default. pg_cron, Supabase's redirect settings and the phone must use the production domain.

**Promise / async / await.** A Promise is a value that arrives later (a database answer, a network reply). An `async` function always returns one, and `await` pauses that function until the value is ready. Next.js 16 made `cookies()`, `params` and `searchParams` Promises, so they must be awaited.

**Proposal.** Something the model suggests from a capture (a log entry, a plan, a step…), stored as *pending* until you accept, edit or discard it. Nothing AI-made is written without that tap (ADR 0017).

**Proxy (`proxy.ts`).** Code Next.js runs before every matching request (Next 16's new name for "middleware"). Ours refreshes the login and redirects logged-out visitors.

**Pure function.** A function whose output depends only on its inputs and which changes nothing else: no database, no clock, no network. Easy to test. The rules, time maths and scheduling decisions are pure.

**Push subscription (endpoint, payload).** What a browser gives you when it agrees to receive pushes: an *endpoint* (a unique URL at Apple's, Google's, Mozilla's or Microsoft's push service) plus two keys, `p256dh` and `auth`, used to encrypt messages for that device. We store one row per device in `push_subscriptions`. The *payload* is the small encrypted JSON (`{title, body, url, tag}`) we POST to the endpoint. ADR 0011.

**PWA (Progressive Web App).** A website that can be installed to the Home Screen and behave like an app (full screen, icon, push notifications). ADR 0001.

**Query string (`searchParams`).** The `?key=value` part of a URL. Pages read it through `searchParams` (`/review?week=2026-09-21&step=3`, `/login?next=/log`). Anyone can type anything there, so it's treated as untrusted input (see Open redirect).

**Race condition (race).** A bug that depends on timing: two things happen at nearly the same moment (two tabs, two overlapping ticks), and each reads the old state before the other writes. Here, the atomic claim, the partial unique index and `makeRoom()`'s "only if it's still live" update make races harmless. ADR 0006, ADR 0008.

**Ramp.** The four levels of focused blocks per weekday (floors 2, 3, 4, 5). The weekly review suggests the next level when the floor was hit on 4 of the last 5 weekdays; you decide. Weekends never count.

**Rate limit.** A cap on how many requests a service accepts in a period; beyond it, the service answers 429. Supabase's built-in email sender allows only a few login emails an hour; `lib/email.ts` treats Resend's 429 as retryable.

**redirect() / notFound().** Next.js functions that stop a page or server action and send the browser elsewhere: to another URL, or to the 404 page. They work by throwing a special error, so they must not sit inside a `try/catch`; `ActionForm` and `callAction` re-throw them with `unstable_rethrow`.

**Region.** The data centre where code runs. Our Vercel functions run in `fra1` (Frankfurt), next to the Supabase database, so each query is a short trip.

**Regular expression (regex).** A compact pattern language for matching text. In TypeScript a regex sits between slashes (`/^\d{6,10}$/` in `lib/schemas.ts`: "6 to 10 digits and nothing else"). In SQL, `x ~ '\S'` means "contains at least one non-whitespace character", which is how our CHECKs refuse blank text. `PUSH_ENDPOINT_RE` and the matching CHECK on `push_subscriptions.endpoint` only accept real push-service URLs.

**Resend.** An email-sending service with a simple API. We use it for the weekly partner email.

**Retryable (failure).** A failure worth trying again because the cause is temporary (network, server busy). A non-retryable one (bad address) would fail the same way every time, so we record it instead.

**Revalidation (`revalidatePath`).** Telling Next.js that pages it has already rendered are out of date, so they're rendered again with fresh data: the page you're on in the same response, others the next time you open them. `refreshAll()` in `lib/refresh.ts` calls `revalidatePath("/", "layout")` after writes. ADR 0010.

**Role (database role).** Who Postgres thinks is asking. Supabase requests arrive as `anon` (no login), `authenticated` (logged in) or `service_role` (the secret key, which bypasses RLS).

**Rollback / DO block.** A rollback undoes everything a transaction did, as if it never happened. A DO block (`do $$ … $$`) runs a piece of procedural SQL once; if it raises an error, all its changes are rolled back, which is how `supabase/tests/selftest.sql` cleans up after itself, test users included.

**Route group.** A folder in parentheses, like `app/(app)/`, that groups pages under a shared layout without appearing in the URL.

**Route handler.** A file named `route.ts` that answers HTTP requests directly (`export async function POST(request)`), without rendering a page. We have two: `/api/tick` and `/auth/callback`.

**Row-level security (RLS).** A Postgres feature that filters every query by per-row policies. With RLS, the browser can talk to the database directly and still only ever see its own user's rows. ADR 0005.

**RPC (remote procedure call).** Asking a server to run a named function. `db.rpc("claim_due_notifications", { p_limit })` calls that Postgres function through PostgREST, because supabase-js can't express the atomic claim as a plain query.

**Runtime (Node.js / Edge).** The environment server code runs in. Node.js has the full standard library (`node:crypto`, which `web-push` needs); the lighter Edge runtime doesn't. `/api/tick` sets `export const runtime = "nodejs"`, and `instrumentation.ts` only checks settings when `NEXT_RUNTIME` is `nodejs`.

**Safe area.** The part of an iPhone screen not covered by the notch or home indicator. CSS reads it with `env(safe-area-inset-bottom)`, which is how our tab bar sits above the home indicator.

**Schema.** Three meanings here. (1) In Postgres, a named folder for tables, types and functions: `public` (our tables, the only one the API exposes), `auth` (Supabase's users), `extensions`, `vault`, `cron`, `net`; writing `public.items` is "schema-qualifying" a name. (2) The database's overall structure, which a migration changes. (3) A zod schema, a description of valid input (see Zod).

**`search_path`.** The list of schemas Postgres searches when a name isn't schema-qualified. Our functions (`handle_new_user`, `claim_due_notifications`) set it to empty (`set search_path = ''`) and spell out full names like `public.settings` and `public.notifications`, so nobody can trick them by creating a same-named object elsewhere.

**Security Advisor.** Supabase's built-in checker (a "linter") that scans the database for common security and performance mistakes, e.g. extensions installed in `public` or functions callable by anyone. ADR 0014 names the lints the migration avoids.

**Security definer / security invoker.** Whether a Postgres function runs with the privileges of whoever *defined* it (definer, powerful, use sparingly) or whoever *calls* it (invoker, the safe default).

**Send Email hook.** A Supabase Auth setting that, instead of sending an email itself, calls an endpoint you own with the email's details (address, code, link) so your code sends it. Considered and not used in ADR 0004.

**Server action.** An `async` function in a `'use server'` file that the browser can call (usually by submitting a form) but which runs on the server. It's a public endpoint, so it checks the user and validates input every time. ADR 0010.

**Server Component.** A React component that runs only on the server (the default in the App Router). It can read the database directly and sends finished HTML to the browser. It can't have click handlers.

**`server-only`.** An import (`import "server-only"`) that makes the build fail if the file ever ends up in code sent to the browser. It guards secrets.

**Service role / secret key.** The Supabase key that *bypasses* row-level security. Server only, and in this app used only by the scheduler (spec rule 8). Supabase now calls it the *secret key* (`sb_secret_…`).

**Service worker.** A script the browser keeps registered for a site, able to run when the site isn't open. Ours (`public/sw.js`) receives push messages and shows notifications.

**Session.** (1) *Login session*: the proof that you're logged in, kept as Supabase tokens in cookies managed by `@supabase/ssr`. The token expires after about an hour; `proxy.ts` checks and refreshes it on each request. Without a valid session you're redirected to `/login`, and a request that reaches the database anyway runs as `anon`, which is refused outright (ADR 0004, ADR 0005). (2) *Stuck session*: one run of the freeze protocol, a row in `stuck_events`.

**sessionStorage.** Browser storage for small text values that lasts only while the tab is open. The weekly review keeps unsaved drafts there; every access is wrapped in try/catch, because it can be unavailable (e.g. in private mode).

**Sheet (bottom sheet).** A panel that slides up from the bottom of a phone screen for one focused task (park this, retire that). `components/Sheet.tsx` builds it on the browser's native `<dialog>` element, which keeps focus inside, closes on Escape and blocks the page behind.

**Shipped log.** Three lines a day: what moved forward, what you learned, tomorrow's first step (one `log_entries` row). The total count is the one number the app shows prominently, and it only goes up: users can't delete rows.

**Silent push.** A push that arrives but shows no notification (or whose handler fails). WebKit, the engine behind Safari and every iOS browser, deletes a site's push subscriptions after 3 of them, so `public/sw.js` always shows something.

**SMTP.** The standard protocol servers use to send email. "Custom SMTP" means telling Supabase to send its login emails through your own mail server instead of its built-in, rate-limited one. New free-plan Supabase projects can only edit their email templates with custom SMTP on, so Shipped's login emails go through Resend's SMTP server (SETUP 2.6, ADR 0004).

**Speech-to-text (STT).** Turning a recording into text. Shipped uses OpenAI's `gpt-transcribe` behind an `SttProvider` interface, with no language hint so mixed Turkish and English stays as spoken.

**SSRF (server-side request forgery).** Tricking a server into making requests to addresses the attacker chooses. Our database only accepts push endpoints on real push services for this reason.

**Stack trace.** The list of function calls that led to an error, printed when code crashes. Useful to developers in the server log; users never see one, because actions return a sentence instead (`lib/db-errors.ts`, `unexpected()` in `lib/actions/result.ts`).

**Stale (notification).** A claimed notification more than 2 hours past its `fire_at` (`STALE_AFTER_MS`). It's marked `error = 'stale, skipped'` instead of being sent, so downtime doesn't end in a burst of old reminders.

**Standalone (display mode).** A web app opened from the Home Screen, full screen, without Safari's address bar. iOS only allows push notifications in this mode.

**startTransition / transition.** React's way of marking an update as "not urgent", so the screen stays responsive while it happens. Server actions called from buttons run inside one; `useTransition` also gives a `pending` flag.

**Step.** One concrete move on an item, in order. The item page shows them all; everywhere else shows only the next undone one and "+N more". Steps are never deleted.

**Structured outputs.** Asking the model for JSON matching a schema, so its answer is always parseable. Shipped also re-checks every answer with zod and its own rules, because a schema can't express "at most 60 words" or "only numbers from the facts".

**Supabase.** A hosted platform around Postgres that adds authentication, an auto-generated API, scheduled jobs and secret storage. ADR 0003.

**supabase-js / @supabase/ssr.** supabase-js is Supabase's JavaScript library for querying the database and handling login; `@supabase/ssr` wraps it to keep the session in cookies on the server and in the browser. `lib/supabase/` builds three clients from them: as you on the server, as you in the browser, and the scheduler's service-role client.

**Tailwind CSS.** A styling approach where you compose small utility classes (`px-4 text-lg`) in the markup instead of writing separate CSS files. Version 4 keeps its design tokens in `app/globals.css`.

**Tick / scheduler.** The *scheduler* is `POST /api/tick` (`app/api/tick/route.ts`); one run of it is a *tick*. pg_cron calls it every minute. Each tick materialises today's reminders, claims the due ones, skips stale or no-longer-relevant ones, sends the rest, and on review day from 21:00 sends the weekly partner email once. The *tick secret* (`TICK_SECRET`) is the shared password pg_cron sends, so nobody else can trigger a tick. ADR 0007, ADR 0008.

**`timestamptz`.** Postgres's "timestamp with time zone" type. It stores an exact instant (internally in UTC) and converts on display. Every moment in this app uses it. ADR 0009.

**timingSafeEqual.** A comparison that takes the same time however many characters match, so an attacker can't learn a secret by measuring response times. `/api/tick` uses it to check the tick secret.

**Track / item status.** A track is a lane of work, stored as a row you can add, rename, reorder and archive (v2, ADR 0015): Cash, Build (6-week bets), Signal and Family business to start, up to your limit of active tracks. Each item has a status: `live` (the one thing in its track), `parked` (later, with a reason and a review date), `retired` (let go, with a lesson) or `done`.

**Transaction.** A group of database statements that succeed or fail together; no one else sees a half-done state.

**Trigger (database).** A function Postgres runs automatically when something happens to a table, e.g. "after a user is inserted, create their settings row".

**TTL (time to live).** How long something stays valid. `sendPush` gives each push `TTL: 3600`, so the push service keeps trying an offline phone for an hour and then drops the message.

**Turbopack.** The bundler (the tool that turns our TypeScript and CSS into files browsers can load) built into Next.js 16. It's the default; there's no custom config.

**Type check (`tsc --noEmit`, `next typegen`).** `tsc --noEmit` runs the TypeScript compiler only to find type errors, without writing files. `next typegen` first generates types from the `app/` folder, such as `PageProps<"/plans/[id]">` and `LayoutProps`. `npm run typecheck` runs both.

**TypeScript.** JavaScript with types: the compiler checks that you pass a `string` where a `string` is expected, before the code runs.

**Unique constraint.** A rule that no two rows may have the same value(s) in given columns, e.g. `unique (user_id, dedupe_key)`.

**Unit / integration / end-to-end test.** A unit test checks one small piece (usually a pure function) with no database or network; everything in `tests/` is one. An integration test checks pieces working together, e.g. against a real database (`supabase/tests/selftest.sql` is close to one, run by hand). An end-to-end test drives the real UI. ADR 0012.

**useActionState.** A React hook that connects a form to a server action: it calls the action on submit and hands back the action's latest result (e.g. `{ ok: false, message }`) to show.

**User gesture.** A direct user action, like a tap. iOS only shows the notification-permission prompt right after a tap, and only lets a notification tap focus or open the app within about 2 seconds. That's why `enable()` asks for permission before any other `await`.

**UTC (Coordinated Universal Time).** The world's reference clock, with no time zone offset and no DST. All instants are stored in UTC. ADR 0009.

**UUID (universally unique identifier).** A random 128-bit id written as 36 characters, e.g. `3f2a9c1e-7b4d-4e8a-9c21-5d6f0a1b2c3d`. Every row id here is a uuid that Postgres makes with `gen_random_uuid()`, and user ids are uuids too, so ids can't be guessed or counted. `z.uuid()` in `lib/schemas.ts` rejects anything else.

**VAPID.** The key pair that identifies our server to push services. The public key goes into each phone's subscription; the private key signs every push. ADR 0011.

**Vault (Supabase Vault).** Encrypted storage for secrets inside the database. The cron job reads the tick secret from Vault, so the secret never appears in SQL text.

**Vercel.** The hosting service that builds and runs the Next.js app. We use the free Hobby plan.

**Viewer.** Shipped's name for "who is asking": a Supabase client acting as the logged-in user, plus their id, settings, time zone, `now` and *their* `today` (`lib/viewer.ts`). Pages call `getViewer()` (redirects to /login); server actions call `findViewer()` (returns null).

**Vitest.** The test runner. `npm test` runs every `*.test.ts` under `tests/` (the `include` in `vitest.config.ts`). The SQL self-test is separate and run by hand (RUNBOOK).

**Web Push.** The web standard for a server to send a notification to a browser or Home Screen app, even when it's closed, through the platform's push service (Apple's, Google's…). ADR 0011.

**Week (in Shipped).** Monday to Sunday. `reviews.week_start` and the partner email's week are the Monday that started it.

**WOOP.** Wish, Outcome, Obstacle, Plan: a planning method from psychology research. Name what you want, picture the best outcome, name the inner obstacle, then write an if-then plan for it. Step 4 of the weekly review.

**Zod.** A library for describing the shape of data (a schema) and checking real input against it. It runs on the server: server actions check what forms send against zod schemas, mostly in `lib/schemas.ts` (the weekly review's WOOP step builds its own in `lib/actions/review.ts`), and `lib/env.ts` checks environment variables with one. The forms themselves only use HTML checks (`required`, `minLength`), which anyone can bypass, which is why the server always re-checks (ADR 0010).
