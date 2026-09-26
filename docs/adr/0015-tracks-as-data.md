# ADR 0015: Tracks become rows, not a fixed list

**Status:** Accepted · **Date:** 2026-09-26 · Supersedes the track enum of ADR 0006 / 0014

## Context

v1 hard-coded three tracks (`cash`, `build`, `signal`) as a Postgres enum. v2 (SHIPPED_V2_SPEC_FINAL.md §3.1) needs the owner to add, rename, reorder and archive tracks (a fourth, "Family business", from day one), with a cap on how many are active and 6-week bets as a per-track switch instead of "the Build track".

## Options considered

- **Keep the enum, add values by migration.** No UI to manage tracks; every change is a deploy. Rejected.
- **A `tracks` table, items point at it (chosen).** Rules that named the enum move into triggers that read the track row.

## Decision

- `tracks` table with `runs_bets`, `position`, `status` (`active`/`archived`, archive needs a reason). Seeded with Cash, Build (bets), Signal, Family business; `handle_new_user` seeds new users too.
- `items.track_id` replaces `items.track`; migration 0003 backfills by name and re-keys old WOOP answers to track ids. `one_live_item_per_track` is now on `(user_id, track_id)`.
- Triggers: `items_guard` (a live item in a bets track has gates and a gate date; nothing goes live in an archived track; it locks the track row `FOR SHARE` so a concurrent archive can't slip past) and `tracks_guard` (the active-track cap from `settings.max_active_tracks`, no archiving with a live item, no switching bets on over a live item without gates). `lib/rules.ts` mirrors each with a friendly sentence.
- Archiving parks the live item ("track archived", review in 30 days). Tracks are never deleted.
- As in 0001, links to your own rows are composite foreign keys `(id, user_id)`: foreign-key checks bypass RLS, so a plain `references tracks(id)` would accept another user's track id.

## Consequences

- Any code that wants "is this a bet?" asks the track (`tracks(runs_bets)` in the select), including the scheduler's gate reminders.
- Migration 0003 and the code that reads `track_id` must ship together: v1 code breaks the moment `items.track` is dropped. Apply, then deploy immediately.

## What would make us revisit this

- Tracks need sub-tracks or sharing between users.
