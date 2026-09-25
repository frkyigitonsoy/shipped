# Glossary

Every technical term used in this repo, in one or two sentences. Alphabetical. When a term first appears in code or docs, it should be here.

---

**ADR (Architecture Decision Record).** A short document recording one real decision: context, options, choice, consequences, and what would make us change our minds. See `docs/adr/`.

**Anon key / publishable key.** The Supabase key that is *meant* to be public: it's shipped to the browser. It identifies the project, not a user. Row-level security decides what each request may see. Supabase now calls it the *publishable key* (`sb_publishable_…`); we keep the spec's variable name `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

**apple-touch-icon.** The icon iOS uses when you add a site to the Home Screen (it ignores the manifest's icons when this exists). Ours is `public/icons/apple-touch-icon.png`, 180×180.

**App Router.** Next.js's way of mapping folders to URLs: `app/log/page.tsx` is the page at `/log`. Folders in parentheses, like `app/(app)/`, group files without adding to the URL.

**Atomic.** All-or-nothing, with no in-between state visible to anyone else. The notification claim is atomic: finding a row and marking it sent happen as one indivisible step.

**Atomic claim.** Our pattern for "send at most once": one SQL statement selects due notifications, locks them and stamps `sent_at`, and returns them. Only the process that claimed a row sends it. ADR 0008.

**CHECK constraint.** A rule attached to a table column or row that Postgres enforces on every insert and update, e.g. `check (review_dow between 0 and 6)`. A CHECK passes if its expression is true *or NULL*, which is why ours spell out `is not null`.

**Client Component.** A React component that also runs in the browser (marked with `'use client'` at the top of the file). Needed for anything interactive: buttons with `onClick`, timers, reading `navigator`.

**Composite foreign key.** A foreign key made of two columns, e.g. `(item_id, user_id) references items (id, user_id)`: the referenced row must match *both*. We use it so a plan can only point at an item owned by the same user.

**Cron / cron expression.** A schedule written as five fields (minute, hour, day of month, month, weekday). `* * * * *` means "every minute".

**CTE (common table expression).** A named sub-query at the start of a SQL statement: `with due as (select …) update … from due`. `as materialized` forces Postgres to run it exactly once, as written.

**Dedupe key.** A string that names one logical notification, e.g. `morning:2026-09-26` or `plan:<id>`. The database allows each (user, key) pair only once, so creating the same notification twice is harmless. ADR 0008.

**Defense in depth.** Protecting something with several independent layers, so a failure in one is caught by another. "One live item per track" is enforced in the UI, the server and the database. ADR 0006.

**Deploy.** Uploading a version of the app to the hosting provider (Vercel) so it's live at its URL.

**Deployment Protection (Vercel).** Vercel can put a login in front of deployments. By default it protects each deployment's own URL but not the production domain, which is why pg_cron must call the production domain.

**DST (daylight saving time).** Moving clocks forward in spring and back in autumn. Turkey doesn't do it (Istanbul is UTC+3 all year), but the code handles it for zones that do.

**Enum (enumerated type).** A database type with a fixed list of allowed values, e.g. `track` is one of `cash`, `build`, `signal`. Typos are rejected.

**Environment variable.** A named setting given to a program from outside its code (`TICK_SECRET=…`). Secrets live in environment variables so they never appear in the repository. Locally they're in `.env.local`; on Vercel they're set in the project settings.

**Error boundary.** A React component that catches errors thrown while rendering the pages inside it and shows a fallback instead of a blank screen. Ours is `app/(app)/error.tsx`.

**Foreign key.** A column whose value must match a row in another table (`plans.item_id` must be a real `items.id`). Postgres checks it on every write.

**Forgiveness line.** A sentence you write for yourself (in Settings) and read in large type when you press "I'm stuck". The default: "Lost time is lost. Blaming myself won't get it back; the next 10 minutes might."

**FOR UPDATE SKIP LOCKED.** SQL that locks the rows a query selects (`for update`) and skips rows another transaction has already locked (`skip locked`) instead of waiting. It's the core of the atomic claim.

**Freeze protocol.** The "I'm stuck" flow: name the feeling, read your forgiveness line, shrink the step to 10 minutes, start a timer. `/stuck`.

**Gate review / 6-week bet.** A build-track item is a bet with a fixed length (42 days). On day one you write its gates ("Continue if… / Kill if…"). On the gate date you must decide, continue or kill, before anything else can take the build slot.

**Grant.** Permission for a database *role* to use a table or function at all (`grant select on items to authenticated`). Checked *before* row-level security.

**Hydration.** The browser taking over server-rendered HTML and making it interactive. If the browser would render something different from the server (e.g. the current time), React warns about a "hydration mismatch". That's why the countdown only shows real numbers once it's in the browser.

**IANA time zone.** A standard name for a region's clock rules, like `Europe/Istanbul` or `America/New_York`. Better than "UTC+3", because it knows the history and DST rules.

**Idempotency key.** A unique label sent with a request so that repeating it has no extra effect. Resend sends an email only once per key within 24 hours; we use `partner-email/<user>/<week>`.

**Idempotent.** Doing it twice has the same effect as doing it once. Our scheduler is idempotent: running `/api/tick` twice in a row never creates or sends anything extra.

**Index.** A lookup structure that lets the database find rows without scanning the whole table, like a book's index. Some indexes are also rules (a *unique* index).

**JWT (JSON Web Token).** A signed token saying who you are (your user id, expiry). Supabase stores it in a cookie after login; the database reads your id from it with `auth.uid()`.

**Magic link.** Logging in by clicking a one-time link sent to your email, with no password. Our email also contains a 6-digit code for the iPhone Home Screen app. ADR 0004.

**Manifest (web app manifest).** A small JSON file (`/manifest.webmanifest`, generated from `app/manifest.ts`) telling the browser the app's name, icons and that it should open full-screen when added to the Home Screen.

**Materialise.** Turn a rule ("a morning prompt every day at 09:00") into a concrete row ("morning:2026-09-26, fire at 06:00 UTC"). The scheduler does this every minute for "today".

**Migration.** A SQL file that changes the database schema, applied once, in order. Ours is `supabase/migrations/0001_init.sql`. You don't edit an applied migration; you add a new one.

**Next.js.** A React framework for building full websites: pages, server code and routing in one project. We use version 16. ADR 0002.

**`NEXT_PUBLIC_` prefix.** Next.js copies environment variables with this prefix into the browser bundle. Anything secret must *not* have it.

**Open redirect.** A bug where a link like `/login?next=https://evil.example` sends you to another site after a real login. `lib/safe-next.ts` only allows paths on our own site.

**OTP (one-time password).** A short code that works once, like the 6-digit login code in our email.

**Partial index.** An index that only includes rows matching a condition (`where status = 'live'`). A *partial unique index* makes values unique only among those rows. That's how we allow many parked items per track but one live one.

**pg_cron.** A Postgres extension that runs SQL on a schedule inside the database. Ours calls `/api/tick` every minute. ADR 0007.

**pg_net.** A Postgres extension that lets SQL make HTTP requests (`net.http_post`). It's how pg_cron reaches our app.

**PKCE.** A login safety check: the browser that asks for a login keeps a secret, and the login link only works in that same browser. It's why a link requested in the Home Screen app fails in Safari.

**Policy (RLS policy).** A rule attached to a table saying which rows a database role may see or change, e.g. `using ((select auth.uid()) = user_id)`.

**Postgres (PostgreSQL).** The open-source relational database underneath Supabase: tables, SQL, constraints, transactions.

**Proxy (`proxy.ts`).** Code Next.js runs before every matching request (Next 16's new name for "middleware"). Ours refreshes the login and redirects logged-out visitors.

**Pure function.** A function whose output depends only on its inputs and which changes nothing else: no database, no clock, no network. Easy to test. The rules, time maths and scheduling decisions are pure.

**PWA (Progressive Web App).** A website that can be installed to the Home Screen and behave like an app (full screen, icon, push notifications). ADR 0001.

**Region.** The data centre where code runs. Our Vercel functions run in `fra1` (Frankfurt), next to the Supabase database, so each query is a short trip.

**Resend.** An email-sending service with a simple API. We use it for the weekly partner email.

**Retryable (failure).** A failure worth trying again because the cause is temporary (network, server busy). A non-retryable one (bad address) would fail the same way every time, so we record it instead.

**Role (database role).** Who Postgres thinks is asking. Supabase requests arrive as `anon` (no login), `authenticated` (logged in) or `service_role` (the secret key, which bypasses RLS).

**Route group.** A folder in parentheses, like `app/(app)/`, that groups pages under a shared layout without appearing in the URL.

**Route handler.** A file named `route.ts` that answers HTTP requests directly (`export async function POST(request)`), without rendering a page. We have two: `/api/tick` and `/auth/callback`.

**Row-level security (RLS).** A Postgres feature that filters every query by per-row policies. With RLS, the browser can talk to the database directly and still only ever see its own user's rows. ADR 0005.

**Safe area.** The part of an iPhone screen not covered by the notch or home indicator. CSS reads it with `env(safe-area-inset-bottom)`, which is how our tab bar sits above the home indicator.

**`search_path`.** The list of schemas Postgres searches when a name isn't schema-qualified. Functions set it to empty (`set search_path = ''`) and spell out `public.items`, so nobody can trick them by creating a same-named object elsewhere.

**Security definer / security invoker.** Whether a Postgres function runs with the privileges of whoever *defined* it (definer, powerful, use sparingly) or whoever *calls* it (invoker, the safe default).

**Server action.** An `async` function in a `'use server'` file that the browser can call (usually by submitting a form) but which runs on the server. It's a public endpoint, so it checks the user and validates input every time. ADR 0010.

**Server Component.** A React component that runs only on the server (the default in the App Router). It can read the database directly and sends finished HTML to the browser. It can't have click handlers.

**`server-only`.** An import (`import "server-only"`) that makes the build fail if the file ever ends up in code sent to the browser. It guards secrets.

**Service role / secret key.** The Supabase key that *bypasses* row-level security. Server only, and in this app used only by the scheduler (spec rule 8). Supabase now calls it the *secret key* (`sb_secret_…`).

**Service worker.** A script the browser keeps registered for a site, able to run when the site isn't open. Ours (`public/sw.js`) receives push messages and shows notifications.

**SSRF (server-side request forgery).** Tricking a server into making requests to addresses the attacker chooses. Our database only accepts push endpoints on real push services for this reason.

**Standalone (display mode).** A web app opened from the Home Screen, full screen, without Safari's address bar. iOS only allows push notifications in this mode.

**startTransition / transition.** React's way of marking an update as "not urgent", so the screen stays responsive while it happens. Server actions called from buttons run inside one; `useTransition` also gives a `pending` flag.

**Supabase.** A hosted platform around Postgres that adds authentication, an auto-generated API, scheduled jobs and secret storage. ADR 0003.

**Tailwind CSS.** A styling approach where you compose small utility classes (`px-4 text-lg`) in the markup instead of writing separate CSS files. Version 4 keeps its design tokens in `app/globals.css`.

**`timestamptz`.** Postgres's "timestamp with time zone" type. It stores an exact instant (internally in UTC) and converts on display. Every moment in this app uses it. ADR 0009.

**timingSafeEqual.** A comparison that takes the same time however many characters match, so an attacker can't learn a secret by measuring response times. `/api/tick` uses it to check the tick secret.

**Transaction.** A group of database statements that succeed or fail together; no one else sees a half-done state.

**Trigger (database).** A function Postgres runs automatically when something happens to a table, e.g. "after a user is inserted, create their settings row".

**Turbopack.** The bundler (the tool that turns our TypeScript and CSS into files browsers can load) built into Next.js 16. It's the default; there's no custom config.

**TypeScript.** JavaScript with types: the compiler checks that you pass a `string` where a `string` is expected, before the code runs.

**Unique constraint.** A rule that no two rows may have the same value(s) in given columns, e.g. `unique (user_id, dedupe_key)`.

**useActionState.** A React hook that connects a form to a server action: it calls the action on submit and hands back the action's latest result (e.g. `{ ok: false, message }`) to show.

**UTC (Coordinated Universal Time).** The world's reference clock, with no time zone offset and no DST. All instants are stored in UTC. ADR 0009.

**VAPID.** The key pair that identifies our server to push services. The public key goes into each phone's subscription; the private key signs every push. ADR 0011.

**Vault (Supabase Vault).** Encrypted storage for secrets inside the database. The cron job reads the tick secret from Vault, so the secret never appears in SQL text.

**Vercel.** The hosting service that builds and runs the Next.js app. We use the free Hobby plan.

**Vitest.** The test runner. `npm test` finds `tests/*.test.ts` and runs them.

**Web Push.** The web standard for a server to send a notification to a browser or Home Screen app, even when it's closed, through the platform's push service (Apple's, Google's…). ADR 0011.

**Week (in Shipped).** Monday to Sunday. `reviews.week_start` and the partner email's week are the Monday that started it.

**WOOP.** Wish, Outcome, Obstacle, Plan: a planning method from psychology research. Name what you want, picture the best outcome, name the inner obstacle, then write an if-then plan for it. Step 4 of the weekly review.

**Zod.** A library for describing the shape of data (a schema) and checking real input against it. Our forms and server actions share one set of zod schemas in `lib/schemas.ts`.
