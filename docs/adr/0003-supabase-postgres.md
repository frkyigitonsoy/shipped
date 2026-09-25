# ADR 0003: Supabase (Postgres) as the one data store

**Status:** Accepted · **Date:** 2026-09-25

## Context

The app needs: a place to keep items, plans, log entries and reviews; user login; a way to run something **every minute** even when nobody has the app open; and a safe place for one secret the scheduler uses. Vercel's free plan runs a cron job at most once a day (spec §15.5), so the "every minute" part has to live somewhere else.

**Postgres** is a relational database: tables with typed columns, constraints that reject bad data, and transactions. **Supabase** is a hosted Postgres with extras bolted on: Auth (login), an auto-generated API that the browser can call safely thanks to row-level security (ADR 0005), and Postgres extensions like `pg_cron` (a scheduler inside the database), `pg_net` (HTTP calls from SQL) and Vault (encrypted secrets).

## Options considered

**A. Supabase (chosen).**
- Plus: one service covers database, auth, scheduler (`pg_cron`), outbound HTTP (`pg_net`) and secrets (Vault). Real Postgres means real constraints: the "one live item per track" rule can be a unique index (ADR 0006). There's a free tier.
- Minus: free projects **pause after 7 days without activity** (the every-minute scheduler normally prevents this; see RUNBOOK). Row-level security has to be written correctly or data leaks, and that's on us. Some features are Supabase-specific (Vault, the auth schema).

**B. Firebase (Firestore + Cloud Functions + FCM).**
- Plus: great push tooling (FCM) and a generous free tier.
- Minus: a document database, where "at most one live item per track" can't be a database constraint and needs transactions in code. The scheduled functions need a paid plan. And it's not SQL, which is the more transferable skill for an MIS background.

**C. Plain Postgres (Neon, Railway…) + a separate auth service (Clerk, Auth.js).**
- Plus: no platform lock-in, and each piece is best of breed.
- Minus: two or three services to wire together, and none of them provides a scheduler that runs every minute for free.

**D. SQLite (Turso, or a file).**
- Plus: extremely simple.
- Minus: no built-in scheduler or auth, and Vercel functions can't keep a local file between runs.

## Decision

Supabase Postgres for data, Supabase Auth for login, and `pg_cron` + `pg_net` + Vault for scheduling. The schema lives in `supabase/migrations/`, applied in number order: `0001_init.sql` creates the tables, indexes and policies, and each later change is a new numbered file (currently `0002_partner_email_error.sql`, which adds `partner_emails.error`). An applied migration is never edited.

## Consequences

- Business rules that *can* be database constraints *are* (CHECKs, the partial unique index, `unique (user_id, dedupe_key)`), so they hold even if app code has a bug.
- The app talks to Supabase from the server, as the logged-in user: the publishable key plus that user's session cookie (`lib/supabase/server.ts`), so RLS decides what each request may see. (`lib/supabase/client.ts` exists for browser-side queries, but nothing uses it today.) The secret key exists only on the server, for the scheduler (ADR 0005).
- The RUNBOOK covers the free-tier pause and how to unpause.
- Supabase's newer key names are "publishable" (was "anon") and "secret" (was "service_role"). The environment variables keep the spec's names, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, and hold the new-style keys.

## What would make us revisit this

- The free tier's limits (pausing, 500 MB, email rate limits) start to bite.
- Supabase changes its pricing or features in a way that removes `pg_cron`/`pg_net` from the free tier.
- The app needs offline-first sync, which is a different family of databases.
