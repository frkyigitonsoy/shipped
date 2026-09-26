# ADR 0019: Coaching that suggests, with a distress guard

**Status:** Accepted · **Date:** 2026-09-26

## Context

v2 §7 adds four coaching features: the stuck coach, "Help me split this", "How should I proceed?" and a plan check. They run at the moments the owner is most likely to be stuck or low, so they must never pressure, never block, and never mistake real distress for work friction.

## Options considered

- **Let the model decide everything, including when someone is in distress.** One place to reason, but a missed signal shows cheerful task options to someone who needs something else.
- **A keyword pre-check in code, plus the model's own flag (chosen).**

## Decision

- **Stuck coach** (FAST, temperature 0.4): feeling → which item → forgiveness line → a short message and three 10-minute options, or "Write my own". The coach is asked when the item is chosen, so the answer is usually ready after the forgiveness line. Option texts become the stuck event's `tiny_step`; the message, options and chosen index are saved on `stuck_events`.
- **Distress guard:** a Turkish/English phrase list (`lib/coach/distress.ts`) runs before the model and wins; the model's `distress: true` also routes there. The distress screen shows no options: a warm note, a suggestion to talk to someone trusted or a professional, and 112 for immediate danger.
- **Split** (FAST, 0): 3–7 steps, verb-first, ≤ 12 words, no duplicates, editable before Save; saved with `source = 'ai'`.
- **Proceed** (SMART): next move, cheapest test, question, why; stored in `ai_drafts`, dismissible (`dismissed_at`).
- **Plan check** (FAST, 0): advice only. The form waits at most 6 seconds; no answer, AI off or any error means the plan saves as written.
- Every output is checked in code (`lib/coach/checks.ts`): counts, word limits, no exclamation marks. A failure falls back to the v1 flow.

## Consequences

- Keyword false positives show a kind note instead of options. That's the safe failure.
- The owner always has a manual path one tap away ("Write my own", steps by hand, "Keep mine").

## What would make us revisit this

- False positives become frequent in real use, or the model's distress flag proves reliable enough to drop some phrases.
