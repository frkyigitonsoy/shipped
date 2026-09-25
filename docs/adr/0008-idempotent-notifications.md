# ADR 0008: Idempotent notifications (dedupe key + atomic claim)

**Status:** Accepted · **Date:** 2026-09-25

## Context

Spec rule 4: *every notification is sent at most once; running the scheduler twice must never double-notify.* Double notifications are more than annoying here: this app is supposed to feel calm, and a buzzing phone that repeats itself teaches you to ignore it.

The scheduler (`/api/tick`) is called every minute by `pg_cron`. In real life it can run twice at once (a slow run overlapping the next one), be retried after a timeout, or be triggered by hand (`curl`) while cron is also running.

**Idempotent** means that doing something twice has the same effect as doing it once. Pressing a lift's call button is idempotent; ordering a pizza is not.

There are two separate "twice" problems:

1. **Creating** the same notification twice (two ticks both decide "the 09:00 morning prompt for today should exist").
2. **Sending** the same notification twice (two ticks both find it due and unsent).

## Options considered

**A. Check-then-act in code** ("select where not sent; send; update sent_at").
- Plus: easy to read.
- Minus: a race. Two runs both read "not sent" before either writes, and both send. This is the classic bug the rule exists to prevent.

**B. A queue service** (e.g. a message queue with exactly-once delivery).
- Plus: purpose-built.
- Minus: another service, another account, another failure mode, for one user's handful of messages a day. Spec §3 says no queue service.

**C. Let the database arbitrate (chosen)**, with one mechanism per problem:
1. **Dedupe key + unique constraint.** Each notification has a name: `morning:2026-09-26`, `plan:<id>`, `gate_due:<item>:<date>`. The table has `unique (user_id, dedupe_key)`, and the tick inserts with `on conflict do nothing`. Creating is idempotent: the second insert quietly does nothing.
2. **Atomic claim.** One SQL statement finds due rows *and* stamps `sent_at` in the same transaction: `with due as materialized (select id … for update skip locked) update notifications … from due … returning *`. `FOR UPDATE` locks the chosen rows, `SKIP LOCKED` makes a concurrent run skip them instead of waiting, and `as materialized` makes Postgres run the locking sub-query exactly once. (The spec writes it as `update … where id in (select … for update skip locked)`; the CTE form is the same idea, made explicit.) Only the rows a run *claimed* get sent, so no row is ever claimed twice.

- Plus: no extra service; correct under concurrency; easy to test (run it twice, count rows).
- Minus: it's **at most once**, not exactly once. If the push service call fails *after* the claim, the row is marked sent with an `error`, and it's not retried. We chose "might miss one" over "might send two" on purpose.

## Decision

Option C, in `supabase/migrations/0001_init.sql` (`unique (user_id, dedupe_key)` and `claim_due_notifications()`) and `app/api/tick/route.ts`. Dedupe keys are built in one place, `dedupeKey` in `lib/schedule.ts`, which also reads them back (`planIdFromKey`, `timerSourceFromKey`, `itemRefFromKey`, `dateFromKey`). The `stuck_timer:<id>:` prefix also appears in LIKE queries in `lib/actions/plans.ts`, `app/(app)/plans/[id]/page.tsx` and `app/(app)/stuck/page.tsx`: change a key format there too.

The weekly partner email uses the same idea: `partner_emails` has primary key `(user_id, week_start)`. The tick *inserts that row first* and sends only if the insert succeeded. Resend also gets an idempotency key (`partner-email/<user>/<week>`), so even two racing sends become one email. What happens after a failure depends on its kind (`sendEmail` reports `retryable`):
- **temporary** (network, 5xx, 429 rate limit): the row is deleted so a later tick retries. That only happens on review day, so retries stop at midnight;
- **permanent** (4xx: bad address, unverified sender): the row is kept with `error` filled in (migration 0002). It's not retried, and Settings shows why.

More guards:

- **Stale skip:** a claimed row whose `fire_at` is more than 2 hours old is marked `error = 'stale, skipped'` instead of being sent (after downtime, a burst of old reminders is worse than none).
- **Still relevant?** Just before sending, `skipReason` (`lib/schedule.ts`) checks whether the world changed since the row was created: the plan was marked done, the 10-minute timer was stopped, the gate was already decided, the parked item was already handled, or the review day moved. Users can't cancel or delete notification rows themselves (the database only lets them *move* unsent ones), so this check is the scheduler's job.
- **Check before claiming:** the VAPID keys are validated *before* `claim_due_notifications` runs. A malformed key makes the tick refuse to start rather than claim reminders it can't send.
- **Honest failures:** if a lookup the send step depends on fails (subscriptions, plans), the claimed rows get that database error written on them, not a misleading "no devices".
- **No endless retries:** a failed send writes `error` on the row and stops.

## Consequences

- Running `curl -X POST …/api/tick` by hand is always safe. That's the manual check in M2's acceptance test.
- Changing a plan's time updates its *unsent* row. Once sent, a notification is history.
- A lost push (phone offline, Apple hiccup) is lost. The settings screen shows the last 10 notifications with any `error`, so a silent failure is at least visible.

## What would make us revisit this

- Missed notifications happen often enough to matter. Then add a bounded retry: a `attempts` column and "re-claim if attempts < 3 and the error was temporary".
- Volume grows beyond what one tick can send in its 60-second limit (then raise the batch size or move to a queue).
