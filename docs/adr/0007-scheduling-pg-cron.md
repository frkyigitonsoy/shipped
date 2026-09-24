# ADR 0007: Scheduling with pg_cron, not Vercel Cron or a queue

**Status:** Accepted · **Date:** 2026-09-25

## Context

Every reminder must go out within about a minute of its time: "09:00 morning", "plan at 07:30", "10 minutes after you pressed I'm stuck". Nothing in a web app runs on its own. Code on Vercel only runs when a request arrives. So *something* has to knock on the door every minute and ask "anything due?". That knock is the **scheduler**.

## Options considered

**A. Vercel Cron.**
- Plus: built into the host; a line in `vercel.json`.
- Minus: on the free Hobby plan it runs **at most once a day**, and only somewhere within the scheduled hour. That's useless for minute-level reminders. Paid plans fix it, but this is a free personal tool.

**B. A queue or job service** (Upstash QStash, Inngest, Trigger.dev, a Redis queue).
- Plus: exact scheduling ("deliver this at 07:30"), retries, dashboards.
- Minus: another account, SDK and failure mode. Spec §3 says no queue service and no Redis.

**C. An external pinger** (a free uptime monitor, GitHub Actions on a schedule).
- Plus: free and simple.
- Minus: GitHub schedules are "best effort" and often late by 5–15 minutes. Uptime monitors are a third party holding the tick secret. Either way it's another place to break.

**D. `pg_cron` in Supabase calling `/api/tick` with `pg_net` (chosen).**
- Plus: the database we already have runs a job every minute (`* * * * *`), for free. `pg_net` makes the HTTP request, and the secret is read from **Vault** at run time, so it never appears in the job's SQL (spec §15.9). The every-minute traffic also keeps the free Supabase project from pausing after 7 idle days.
- Minus: the scheduler lives in the database, not in the repo's code, so it's set up by running `supabase/cron.sql` once (by a human). You debug it with SQL (`cron.job_run_details`, `net._http_response`), which the RUNBOOK covers. A tick every minute is ~43,000 function calls a month, well within Vercel Hobby's 1,000,000.

## Decision

Option D.

- `supabase/cron.sql` (a template with placeholders, safe to commit) stores the secret in Vault and schedules `shipped-tick` every minute: `net.http_post` to `https://<production-domain>/api/tick` with `Authorization: Bearer <secret from Vault>`. A second nightly job trims cron's history. `npm run cron-sql -- <url>` generates the filled-in copy (`supabase/cron.local.sql`, gitignored).
- The target must be the **production domain**. Vercel protects each deployment's own URL with a login by default, and a POST from pg_net can't log in.
- `/api/tick` checks the secret with `crypto.timingSafeEqual` (a comparison that takes the same time whether the first or the last character differs, so an attacker can't guess the secret one character at a time from response times).
- The tick does its work in four steps (materialise, claim, send, partner email; see ADR 0008 and the comments in `app/api/tick/route.ts`) and logs one JSON line per run.

## Consequences

- If the app is down, ticks fail and reminders are late. When it comes back, anything more than 2 hours late is skipped rather than sent in a burst.
- `cron.job_run_details` saying "succeeded" only means the request was *queued*. Whether `/api/tick` answered 200 is in `net._http_response` (kept 6 hours). The RUNBOOK has both queries.
- Rotating the tick secret means updating it in three places: `.env.local`, Vercel, and Vault (re-run `npm run cron-sql`).

## What would make us revisit this

- Minute precision isn't enough (say, "remind me at 07:30:00 exactly") or volume grows: a proper job queue.
- The app moves to Vercel Pro (per-minute Vercel Cron becomes possible, keeping the scheduler in the repo).
- Supabase removes `pg_cron`/`pg_net` from the free tier.
