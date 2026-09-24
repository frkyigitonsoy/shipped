# ADR 0009: Store UTC, display local time

**Status:** Accepted · **Date:** 2026-09-25

## Context

Shipped is about *moments*: "09:00 every morning", "Sunday at 18:00", "If it's Tuesday at 07:30, then I…". The owner lives in Istanbul, but the server (Vercel) and the database (Supabase) run in UTC, and the schema is multi-user-ready, so another user might live in London, where clocks change twice a year.

There are two different kinds of "time", and mixing them up causes most time bugs:

- an **instant**: a single point in history, the same everywhere ("2026-09-26 06:00 UTC", which is 09:00 in Istanbul and 07:00 in London);
- a **wall-clock idea**: "09:00", "Sunday", "today". It only becomes an instant once you say *where*.

## Options considered

**A. Store everything in local time** (plain `timestamp`, no zone).
- Plus: what you store is what you see; no conversions.
- Minus: the database can't tell when "09:00" actually happens without knowing the zone. Comparing with `now()` (which is UTC) is wrong by 3 hours, and it breaks as soon as a second user lives elsewhere or clocks change.

**B. Store instants in UTC (`timestamptz`), keep recurring rules as local wall-clock times, convert at the edge (chosen).**
- Plus: "is this due?" is a simple comparison (`fire_at <= now()`), correct for every user. Recurring prompts stay correct across daylight-saving changes, because "09:00" is re-converted every day.
- Minus: conversions must happen in exactly the right places, and they're easy to get wrong without tests.

**C. Store UTC and do all conversions in the browser.**
- Plus: the browser knows the device's zone.
- Minus: the scheduler runs with no browser at all, so it has to know the user's zone anyway. The zone therefore lives in `settings.timezone`.

## Decision

- Instants (`fire_at`, `trigger_at`, `sent_at`, `created_at`…) are `timestamptz`, which Postgres stores as UTC.
- Wall-clock settings (`morning_time`, `evening_time`, `review_time`) are `time`, and `review_dow` is a weekday number. They're interpreted in `settings.timezone` (default `Europe/Istanbul`).
- Calendar dates that belong to the user's day (`log_entries.entry_date`, `items.review_on`, `items.cycle_ends_on`, `reviews.week_start`) are `date`, computed in the user's zone.
- **All conversions live in `lib/time.ts`**, tested in `tests/time.test.ts` (including around midnight and a daylight-saving zone), using `date-fns` + `date-fns-tz`.

## Consequences

- The scheduler's "materialise" step asks lib/time.ts "what is *today* for this user?" and "when is 09:00 today, in UTC?" every tick.
- A `date` is never turned into a `Date` object at midnight UTC for display, because it can shift by a day. `formatLocalDate` exists for that reason.
- Forms send local date + time. Server actions convert them to UTC with the user's zone, not the server's.

## What would make us revisit this

- We add a feature that needs "floating" times that follow the user as they travel (e.g. "09:00 wherever I am"). Today, changing the time zone setting re-anchors future recurring prompts, but plans already scheduled stay at their instant.
