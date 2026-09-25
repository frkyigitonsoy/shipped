# ADR 0013: Deploying with the Vercel CLI from this folder

**Status:** Accepted · **Date:** 2026-09-25 · **Updated:** 2026-09-26 (code backed up to a private GitHub repo; plan for preview deployments)

## Context

The app runs on Vercel (ADR 0002). Getting code from this Mac to Vercel, and getting the secrets there *without* them passing through chats, screenshots or git, needs a deliberate path. The owner has a Vercel account and no GitHub CLI installed.

A **deploy** uploads the code; Vercel then installs dependencies, runs `next build`, and serves the result at a URL. **Environment variables** (the secrets) are stored per project in Vercel and injected at build and run time.

## Options considered

**A. GitHub repository + Vercel's Git integration.**
- Plus: the industry default. Every `git push` deploys automatically, you get preview deployments per branch, and GitHub is an off-machine backup.
- Minus: needs a GitHub account, a repository, and git credentials on this Mac, and secrets still have to be entered in Vercel's dashboard by hand.

**B. Vercel CLI from this folder (chosen for now).**
- Plus: one-time `npx vercel@latest login` (a browser click). After that, `vercel deploy --prod` uploads this folder, and `vercel env add NAME production` reads a secret from standard input, so a small script can copy values from `.env.local` into Vercel without printing them. Nothing extra to install permanently (`npx` downloads the CLI when needed).
- Minus: deploys are manual (you run a command). No automatic backup of the code off this Mac.

**C. Upload through the Vercel connector in Claude.**
- Plus: no login step.
- Minus: every file's content, including secrets for the environment variables, would pass through the chat transcript. That's the wrong place for secrets.

## Decision

Option B:

- `vercel.json` pins functions to **`fra1` (Frankfurt)**, next to the Supabase database in `eu-central-1`. Vercel's default is Washington, D.C. (`iad1`), which would add roughly 90 ms to *every* database query, and one page may make several.
- `docs/SETUP.md` has the exact commands: `vercel link`, the env-copy loop, `vercel deploy --prod`.
- Vercel marks production variables as **sensitive** by default: they can't be viewed again in the dashboard, only replaced. `.env.local` stays the source of truth.
- The CLI never uploads `.env.local` (it's on its built-in ignore list). `.vercelignore` repeats that explicitly and adds `supabase/cron.local.sql`, the generated file with the real tick secret. It also skips `.claude/` and `tsconfig.tsbuildinfo`, which the build doesn't need.
- `vercel link` appends a `VERCEL_OIDC_TOKEN` line to `.env.local` and `.env*` to `.gitignore`. The token is for Vercel's own services and Shipped doesn't use it; `.gitignore` has `!.env.example` so the template stays committed.
- **Update, 26 Sep 2026:** the code is also pushed to a **private** GitHub repository, `shipped`, as an off-machine backup. GitHub is deliberately **not** connected to Vercel: deploys still come only from this folder through the CLI, until v2 work starts (see below).

## Consequences

- To ship a change: `npm run check`, commit, `git push`, then `npx vercel@latest deploy --prod`.
- **Changing an environment variable needs a redeploy.** `NEXT_PUBLIC_*` values are baked into the JavaScript at build time.
- The URL printed by `vercel deploy` is that deployment's private URL. The public address is the project's production domain (`https://<project>.vercel.app`), and that's the one pg_cron and the phone use.

## What would make us revisit this

- **When v2 work starts:** connect the GitHub repo to Vercel (Project → Settings → Git). Every pushed branch then gets a *preview deployment*, its own URL for trying a change before it goes live, and `main` deploys to production by itself. Two things must be settled first:
  - Previews run with the **Preview** environment's variables. Today every variable is Production-only, so a preview wouldn't even start.
  - If Preview simply gets the production values, every preview reads and writes the **production Supabase database**: your real items, plans and log, and a preview's test "I'm stuck" timer would land in your real notifications. The planned fix is a separate Supabase project for previews (free plan), with its own keys in the Preview environment. pg_cron only ever calls the production domain, so previews never run the scheduler either way.
- A second person contributes code.
