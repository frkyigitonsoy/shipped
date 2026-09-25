# ADR 0006: "One live item per track" enforced in three layers

**Status:** Accepted · **Date:** 2026-09-25

## Context

The core of the framework is focus: in each track (cash, build, signal) exactly one thing is *live*. Everything else is parked with a review date, retired with a lesson, or done. If the app ever let two items be live in one track, it would quietly stop doing its one job.

A rule can be enforced in three places:

1. **The database** (Postgres): refuses bad data, whoever sends it.
2. **The server** (a server action in `lib/actions/items.ts`): checks before writing and explains in a sentence.
3. **The UI** (the forced "park, retire or finish" dialog on `/tracks`): stops you before you submit and offers the right next step.

**Defense in depth** is the security idea of layering independent protections, so a hole in one layer is caught by another.

## Options considered

**A. UI only.**
- Plus: the best experience, and the least code.
- Minus: anything that bypasses the page (a second tab, a double-tap, a bug in the form, a future API) breaks the rule silently.

**B. Database only.**
- Plus: impossible to violate, whoever writes.
- Minus: the user sees a raw error like `duplicate key value violates unique constraint "one_live_item_per_track"`, and has no path forward.

**C. Server + database.**
- Plus: correct and readable errors.
- Minus: the user finds out only *after* filling a form, and still has to go and park the other item themselves.

**D. All three layers (chosen).**
- Plus: the UI guides (the dialog appears *before* you commit and offers park / retire / done / cancel). The server explains (a friendly message if the UI was bypassed). The database guarantees (even two simultaneous requests can't both win).
- Minus: the rule is written three times. They must agree, or the layers will contradict each other.

## Decision

All three, with one shared source of truth for the logic (`lib/rules.ts`). The wording lives in two places: `lib/rules.ts` for the friendly check, `lib/db-errors.ts` for when the database refuses a write.

- **Database:** `create unique index one_live_item_per_track on items (user_id, track) where status = 'live';`, a *partial unique index*: uniqueness is checked only among live rows.
- **Server:** `lib/actions/items.ts` calls `checkCanGoLive()` from `lib/rules.ts` first, which names the item already live ("Cash already has a live item: "…". Park it, retire it or mark it done first."). If the database still says `23505` (unique violation, e.g. a race between two tabs), `dbFailure()` in `lib/db-errors.ts` recognises the constraint `one_live_item_per_track` and returns its own shorter sentence: "That track already has a live item. Park, retire or finish it first."
- **UI:** `/tracks` calls the same `liveItemIn()` to decide whether "Make live" opens the forced-choice dialog.

To swap which item is live, the action demotes the current item first and then promotes the new one. There's never a moment with two live items, so the index never fires in normal use.

## Consequences

- `lib/rules.ts` is the one place to read the rule; tests cover it (`tests/rules.test.ts`).
- The swap is two statements, not one transaction. If the second fails (network drop), you end up with *no* live item in that track, never two. That's safe, and you can press "Make live" again.
- The same pattern (rule in `lib/rules.ts`, a CHECK in SQL, guidance in the UI) is reused for "parking needs a reason and date" and "retiring needs a lesson".

## What would make us revisit this

- If the half-finished swap above ever happens in practice, move the swap into a single Postgres function (one transaction, still `security invoker` so RLS applies).
- If the framework changes to allow, say, two live items in `cash`, the index becomes a trigger or the rule leaves the database.
