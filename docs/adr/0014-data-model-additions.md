# ADR 0014: Additions to the spec's data model

**Status:** Accepted · **Date:** 2026-09-25

## Context

The build spec (§6) defines the schema and says: *"You may improve internals; do not change the data contracts without saying so in an ADR."* While building, a few gaps showed up where the spec's schema either couldn't express a rule it states elsewhere or left a small hole. This ADR lists every place `supabase/migrations/0001_init.sql` differs from spec §6, so you can diff the two with confidence.

## Options considered

**A. Follow §6 to the letter** and enforce the extra rules only in TypeScript.
- Plus: the schema matches the spec exactly.
- Minus: rules the spec calls invariants (§2) would hold only as long as every code path remembers them.

**B. Make small, additive changes (chosen)**: extra constraints, two nullable columns (`settings.display_name` in 0001, `partner_emails.error` in migration 0002), and helper functions. Nothing is renamed or removed.
- Plus: more of the rules are guaranteed by the database. Existing queries written against §6 still work.
- Minus: the schema no longer matches the spec byte for byte, so this list must be kept up to date.

## Decision

These are the differences. Every table and column of §6 exists with the same name and type. A few of §6's constraints are *replaced* by stricter versions, listed here.

| Change | Why |
|---|---|
| `items`: the spec's two CHECKs are replaced by named ones (`parked_needs_reason_and_date`, `retired_needs_lesson`) that also reject **blank** text (`x ~ '\S'`: at least one non-whitespace character) | A reason of `"   "` or a lone newline is no reason. The spec's `is not null` alone would allow it. Naming them makes the error message point at the rule. |
| `items`: `build_needs_gates` CHECK | §9.2 says a build item *requires* gates. Now the database agrees. |
| `items`: `live_build_needs_gate_date` CHECK | A live bet without `cycle_ends_on` would never reach its gate, and the gate logic assumes the date exists. |
| `items`: `unique (id, user_id)` + **composite foreign keys** from `plans` and `log_entries` (replacing the spec's `references items(id)`) | Foreign-key checks don't go through RLS, so with a plain `references items(id)` a user could link a plan to someone else's item id. The composite key forces "same user". ADR 0005. |
| `plans.action`, `log_entries.moved_forward`, `stuck_events.tiny_step`: `x ~ '\S'` | Required text shouldn't be empty or blank. The *4-word* rule for plan actions stays in `lib/rules.ts`, because word counting belongs in one place. |
| Extensions created `with schema` (`pg_catalog` for pg_cron, `extensions` for pg_net and moddatetime, `vault` for Vault) | Without it they'd land in `public`, the schema the API exposes (security advisor lint 0014). |
| The spec's unnamed `notifications (fire_at) where sent_at is null` index is named `notifications_due_idx` | Same index; a name makes it findable in query plans and the advisor. |
| RLS policies are `to authenticated` and use `(select auth.uid())` | Anonymous requests never match a policy, and `(select …)` is evaluated once per query instead of per row (advisor lint 0003). |
| `revoke execute` on Supabase's own `public.rls_auto_enable()` | A helper Supabase created with the project. It's callable by anyone through the API by default, and Shipped doesn't need that. |
| `settings.display_name text` (nullable) | The partner email subject is "{name}'s week". The spec hard-codes "Yiğit", but the schema is multi-user-ready, so the name is a setting. If empty, the subject is "Weekly update — {dates}". |
| `settings.timezone` CHECK (must be a zone Postgres knows) | A typo'd zone would make the scheduler fail for that user every minute. zod checks it in the form, and the database checks it for any other writer. |
| `push_subscriptions.endpoint` CHECK (Apple/Google/Mozilla/Microsoft push hosts only) | The scheduler POSTs to this URL. Without the allowlist, a logged-in user could store any URL and make our server call it (server-side request forgery). Found in the pre-apply security review. |
| `notifications`: three narrow policies instead of one "own rows" | Users may read their rows, insert only `plan`/`stuck_timer` reminders (unsent), and edit only *unsent* rows' `fire_at/title/body/url` (column-level grant). Otherwise a user could reset `sent_at` and be sent the same notification twice, breaking rule 4 in the database. |
| `partner_emails`: read-only for users | It's the scheduler's "once per week" guard. Only the service role writes it. |
| **Migration 0002:** `partner_emails.error text` (nullable) | The row claims the week *before* sending. Without this column, a permanent send failure (e.g. Resend refusing an unverified sender) would leave a row that looks like "sent". Now Settings can show "couldn't be sent: <reason>". Added as a new migration because 0001 was already applied. |
| Extra indexes on `user_id`/foreign-key columns | RLS filters every query by `user_id`, and Postgres doesn't index foreign keys automatically. |
| `handle_new_user()` trigger on `auth.users` | The spec seeds settings "for existing users", but the owner's account is created *after* the migration runs (at first login). The trigger creates the settings row at signup, so code can assume it exists. |
| `claim_due_notifications(p_limit)` function | supabase-js can't express `update … where id in (select … for update skip locked) returning *`, so the atomic claim (ADR 0008) lives in SQL and is callable only by the service role. |
| Explicit `grant`/`revoke` statements, and **no DELETE for users** (except their own push subscriptions) | See ADR 0005. Which database roles may touch which tables and functions is written down, not left to platform defaults. Refusing DELETE puts spec rule 6 ("nothing is ever hard-deleted") and "the shipped count only goes up" into the database itself. |

## Consequences

- `lib/supabase/database.types.ts` is generated from the real database, not written by hand, so it includes these additions. It doesn't update itself: after every new migration, regenerate it (the command is at the top of that file) and run `npm run typecheck`.
- Any future schema change goes in a *new* migration file with the next number (`0003_…sql` at the time of writing), never an edit to one already applied (0001 and 0002 both are). New tables must repeat 0001's `revoke all … from anon, authenticated, service_role`. Add a row to this table, or write a new ADR if the change is bigger.

## What would make us revisit this

- The spec is revised. Then fold these into it and mark this ADR "superseded".
