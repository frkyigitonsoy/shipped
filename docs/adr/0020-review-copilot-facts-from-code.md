# ADR 0020: The review copilot: facts from code, words from the model

**Status:** Accepted · **Date:** 2026-09-26

## Context

The weekly review copilot (v2 §8) drafts a summary, patterns, plan challenges, a ramp note and the partner email. Models are poor at counting and happy to invent plausible numbers; the partner email goes to another person.

## Options considered

- **Give the model the raw rows and let it count.** Simple, but numbers can't be trusted.
- **Compute every number in code first; the model only words it; code checks every number (chosen).**

## Decision

- `lib/review/stats.ts` computes the week (Monday–Sunday, local) into stable keys: blocks per day and floor hits, level-up eligibility, steps, log, plans created/scheduled/done and completion by time bucket (morning < 12:00, afternoon to 17:00, evening after), stuck moments by feeling, track and time, items created/parked/retired/done, gates due, and `data_days`.
- The SMART model gets those stats (key, value, label), the week's log text and next week's plans. `lib/review/copilot.ts` then drops patterns citing unknown keys or numbers not among the cited stats' values, and rejects a summary, ramp note or partner email containing any number not in the facts. Word limits apply.
- Below 10 days of data, patterns aren't requested; the panel shows "Patterns start after about two weeks of use. Here are this week's numbers."
- The review gains two steps: **The ramp** (Level up / Stay, saved to `reviews.ramp_decision` and `settings.ramp_level`; re-saving can't level up twice) and **Finish**, where the partner email draft is editable. The edited text is kept on the review's `ai_drafts` row (`partner_email_final`); the Sunday email uses it only if the review was completed, otherwise the v1 template goes out.

## Consequences

- Stat-key changes break old drafts' "From:" labels, never numbers.
- A draft can fail validation twice and fall back; the review works as in v1.

## What would make us revisit this

- Multi-week trends: they'd need their own computed keys first.
