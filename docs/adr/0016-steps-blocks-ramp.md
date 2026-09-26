# ADR 0016: Steps, focused blocks and the ramp

**Status:** Accepted · **Date:** 2026-09-26

## Context

v2 §3.2–3.3 adds what happens *inside* a live item: an ordered list of steps, timed focus blocks, and a "ramp" that asks for a few more completed blocks per weekday as habits settle, without guilt mechanics.

## Options considered

- **Levels in the database** (a ramp table). More flexible, but nothing needs editing at runtime.
- **Levels in code (chosen):** `lib/ramp.ts` holds the four levels (floor/target 2/4, 3/6, 4/8, 5/9). The database stores only the owner's level and start date.

## Decision

- `steps`: ordered by `position`, reordered with up/down (renumbered 0, 1, 2…), never deleted. Everywhere except the item page shows only the next undone step and "+N more". "Make it a plan" links `plans.step_id`.
- `blocks`: 25/50/90 minutes in the UI (1–120 allowed by the database, for tests). Starting one writes a `block_timer` notification at `started_at + planned_minutes`; finishing or stopping early closes the block, and the scheduler skips the timer of a closed block. One block runs at a time: starting a new one closes any open one, counting it as completed only if its full time had passed.
- A weekday "hits the floor" at `completed >= floor`. Level-up is only ever *suggested* (floor hit on 4 of the last 5 weekdays); weekends never count.

## Consequences

- Stopping early is recorded plainly (`completed = false`) and shown as "Saved"; no screen compares days or shows a shortfall.
- The review copilot (V4) reads blocks and steps; their shape is fixed here.

## What would make us revisit this

- The owner wants custom levels, or blocks outside a track (the columns already allow `track_id` null).
