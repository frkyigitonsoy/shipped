# ADR 0021: AI wording for notifications, composed ahead and never waited for

**Status:** Accepted · **Date:** 2026-09-26

## Context

v2 §9 lets the model word the three notifications the owner relies on (morning, plan, evening) from real data. Notifications are the one AI output shown without approval, so they must never be late, never invent facts, and never guilt.

## Options considered

- **Write the text at send time.** Simplest, but a slow model delays the push, breaking "never delay a notification for AI".
- **Compose ahead in the tick, send whatever is ready (chosen).**

## Decision

- Migration 0004 adds `notifications.ai_title / ai_body / ai_status / ai_generated_at` and `settings.ai_notifications` (default on) and `notification_language` (auto / en / tr).
- A **compose** step in `/api/tick` (between materialise, unchanged, and claim) takes unsent morning/plan/evening rows due in the next 10 minutes, 5 per tick, one at a time, stopping after 35 seconds. It builds facts in code (`lib/notify/facts.ts`), calls FAST (8 s, temperature 0.3, no retry), checks the text (`lib/notify/compose.ts`) and stores `ok`, `fallback` or `skipped`.
- Rules in code: title ≤ 40 and body ≤ 170 characters; any digit must appear in the facts; `!`, emoji or guilt/streak words mean the template. Any failure means the template, logged in `ai_calls` with `ok = false`.
- Evening: a log with tomorrow's first step is `skipped` (no push). A zero-activity day gets the fixed line "Quiet day. One line about anything that moved?" without a model call. The evening push opens `/capture?mode=evening`.
- Sending uses the AI text only if `ai_status = 'ok'`; otherwise the v1 template, exactly as before.
- Migration 0005: editing an unsent notification's time, title or body clears its AI text, so a stale wording is never sent.
- Settings: the on/off switch (off means no AI calls), the language, previews of the morning and evening text with "Send as test push", and a note about hiding lock-screen previews in iOS.

## Consequences

- A plan created less than 10 minutes before it fires may go out with its template.
- A tick that composes also takes longer (up to 35 s of a 60 s budget); claiming and sending still follow in the same run.

## What would make us revisit this

- The owner wants AI wording on other kinds; each would need its own facts and rules.
