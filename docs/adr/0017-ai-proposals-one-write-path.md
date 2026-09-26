# ADR 0017: AI proposes, the owner decides, and one path writes

**Status:** Accepted · **Date:** 2026-09-26

## Context

v2 adds language models to capture, coaching, the review and notification wording (SHIPPED_V2_SPEC_FINAL.md §1, §5). A model can be wrong, invent things, time out or cost money. The app's rules (one live item per track, a reason to park…) must hold no matter who wrote the data.

## Options considered

- **Let the model call tools that write directly.** Fast, but nothing stops an invented plan or a rule broken by a confused model.
- **Store proposals; the owner accepts; accepting calls the manual code (chosen).**

## Decision

- Model output is stored as `proposals` (captures) or `ai_drafts` (proceed, review). Nothing reaches items, steps, plans, log or tracks until a tap on Accept.
- Accepting runs the same server-side functions as the forms: `lib/items.ts`, `lib/steps.ts`, `lib/plans.ts`, `lib/log.ts`, `lib/tracks.ts`. These moved out of the `'use server'` files so they can be shared without becoming public endpoints.
- Code never trusts the model: every proposal quotes the transcript and the quote is checked, every id must be one the context pack showed, times are converted and past plans dropped, payloads pass the forms' zod schemas, numbers in AI text must come from the facts given.
- `lib/ai/client.ts` is the only way to call Claude: budget check (`MAX_AI_USD_PER_DAY`), timeout, structured JSON output re-validated with zod, one retry with the error appended, and an `ai_calls` row per call with tokens, cost and latency. It never throws; every feature has a v1 fallback.

## Consequences

- AI failure is boring: no key, budget reached, timeout or bad output all end in the v1 screen plus one line of text.
- The spend is visible in Settings → AI and capped per day.

## What would make us revisit this

- The owner wants some low-risk proposals applied automatically (e.g. log entries). That would need its own ADR.
