# ADR 0012: Testing strategy: what is tested and what is not

**Status:** Accepted · **Date:** 2026-09-25

## Context

The app has one user, and the owner is learning. Tests have to earn their place: catch the bugs that would really hurt (a double notification, a 3-hour time-zone shift, two live items), run in seconds, and be readable as documentation of the rules.

The riskiest code is not the pages. It's the **rules** (spec §2), the **time-zone arithmetic** and the **scheduler's decisions**. Those are also the parts that can be written as **pure functions**: given the same inputs, they always return the same output and touch nothing else (no database, no clock, no network). Pure functions are the cheapest thing in software to test.

**Vitest** is a test runner: it finds `*.test.ts` files, runs every `it(...)` block and reports which `expect(...)` failed.

## Options considered

**A. Unit tests on pure functions only (chosen as the base).**
- Plus: fast (the whole suite runs in about a second), deterministic, needs no accounts or network, and each test reads as an example of a rule.
- Minus: doesn't prove the pieces are wired together correctly (that the action calls the rule, or that SQL matches TypeScript).

**B. Add integration tests against a real database** (local Supabase in Docker, or a test project).
- Plus: tests RLS, constraints and the claim function for real.
- Minus: needs Docker or a second project plus seeding and cleanup, which is a lot of machinery for one user. Slow and flaky tests teach you to ignore tests.

**C. Add end-to-end browser tests** (Playwright clicking through the UI).
- Plus: tests what the user actually does.
- Minus: slow and brittle, and it needs a logged-in session and push on a real iPhone. The most important flows (push on iOS) can't be automated at all.

## Decision

1. **Automated (`npm test`)**, in `tests/`:
   - `rules.test.ts`: one live item per track, park/retire requirements, vague plan actions, gate blocking.
   - `time.test.ts`: UTC ↔ Istanbul conversions, including around midnight and across a daylight-saving change.
   - `tick.test.ts`: the rows and dedupe keys the scheduler builds, "materialise twice → one row per key", stale rows skipped, last-second skips (plan done, review day moved), plan/timer notifications.
   - `email.test.ts`: the partner email's subject and content, including "no scores, no comparisons".
   - `safe-next.test.ts`: the `?next=` redirect after login only ever goes to our own pages (no open redirects, including disguised ones with tabs, newlines or backslashes).
   - `boundaries.test.ts`: static checks on the codebase itself: only the scheduler imports the service-role client (spec rule 8), and no secret variable is referenced with a `NEXT_PUBLIC_` name.
2. **Type-checked (`npm run typecheck`)**: TypeScript checks every file, including the database types generated from the schema, so a renamed column fails loudly.
3. **Verified against the real database by a self-test**, `supabase/tests/selftest.sql` (22 checks, run by hand in the SQL Editor, see RUNBOOK). It acts as two users, as a logged-out visitor and as the scheduler, tries every forbidden write, then undoes everything by raising an error on purpose. It proves the partial unique index, the CHECKs, "no deletes", RLS isolation, the composite foreign keys, the narrow notification policies, that anon is refused outright, and that `claim_due_notifications()` hands each row out once. It was first run on 2026-09-25, and all 22 checks passed.
4. **Verified by hand on the device**: the milestone acceptance checks (a plan 2 minutes ahead gives exactly one push; the stuck timer arrives after 10 minutes).

`npm run check` runs 1 and 2 together. Run it before every commit.

## Consequences

- Business logic must stay in pure functions (`lib/rules.ts`, `lib/time.ts`, `lib/schedule.ts`, the email builder in `lib/email.ts`) so it stays testable. Server actions and the tick route are thin wiring around them.
- SQL constraints and RLS are protected by review and the RUNBOOK checks, not by CI. That's a known gap.
- There are no UI component tests. The UI is checked manually at 390 px wide (M4 acceptance).

## What would make us revisit this

- A bug slips through in the wiring between layers (an action forgetting to call its rule, a SQL/TypeScript mismatch). Then add integration tests with a local Supabase.
- More than one person starts using the app, which raises the cost of a broken RLS policy.
