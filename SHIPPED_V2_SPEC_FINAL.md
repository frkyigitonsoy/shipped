# Shipped v2 — final build specification for Claude Code

**Version 2.1 (final) · 26 September 2026**
**Extends SHIPPED_BUILD_SPEC.md (v1). Everything in v1 still applies unless changed here.**
**This file replaces SHIPPED_V2_SPEC.md and SHIPPED_V2_ADDENDUM_NOTIFICATIONS.md if they exist in the repo.**

---

## 0. Working mode and current state

### 0.1 Speed mode

The owner wants v2 live as fast as possible.

- Build all milestones in §10 back to back, deploying after each. Do not stop between milestones unless something only the owner can do is needed (API keys, dashboard clicks). Batch those into **one** checklist at the very start (V0).
- **Suspend the teaching behaviour in CLAUDE.md for this build:** no concept explanations, no comprehension questions, no step-by-step approval. Do not delete those rules from CLAUDE.md; they apply again after this build.
- Still write ADRs, 5–10 lines each (context, decision, consequence). One commit per milestone, plain-language message.
- Never leave production broken: run `npm test` and `npm run build` before every deploy.
- Follow v1 §15 (2026 traps) throughout.

### 0.2 Current state (verified externally on 26 Sep 2026)

- v1 is live on Vercel (CLI deploys) with Supabase. The `pg_cron` tick runs every minute and is healthy. **The tick's materialise counter is correct; do not change that logic.**
- Push notifications and the partner email are confirmed working end to end.
- `EMAIL_FROM` is `Shipped <shipped@updates.yigitonsoy.com>` (Resend domain verified). The partner email is set.
- Supabase dashboard signups are **disabled**. The owner decided **not** to add `shouldCreateUser: false` to the login code. Do not touch the login code, ADR 0004 or `docs/SETUP.md` auth steps.
- The database has little or no user data. Migrations run directly against production (no preview environment for this build), but they **must correctly migrate any existing rows**.
- A maintenance pass may or may not be done: `.vercelignore` excluding `.claude/` and `tsconfig.tsbuildinfo`, and a private GitHub repo named `shipped` (not connected to Vercel). Check in V0 and finish it if needed.
- If any v2 work already exists in the repo (from an earlier version of this spec), audit it against this file and continue from there. Don't rebuild what already matches.

---

## 1. Principles (enforce in code)

1. **AI proposes, the owner decides.** No AI output is written to items, steps, plans, log entries, tracks or reviews without an explicit tap to accept. AI results are stored as proposals or drafts first. (Notification wording is the only AI output shown without approval, and it never changes data.)
2. **One path for writes.** Accepting a proposal calls the same server actions as the manual UI. All v1 rules (one live item per track, park needs reason + date, retire needs lesson, plan validation) apply to AI-originated writes unchanged.
3. **No invented content.** Capture proposals carry a verbatim quote from the transcript, and code verifies it. Every number in the review copilot and in AI notifications comes from code or SQL, never from the model.
4. **AI failure degrades to v1.** If an AI call fails, times out, or the daily AI budget is reached, the feature falls back to the manual v1 flow or template with a one-line notice. Nothing blocks, and notifications are never delayed.
5. **Audio is never stored.** Recordings are transcribed in memory and discarded. Only transcripts are saved.
6. **No guilt mechanics.** No streaks, no red numbers, no shortfall messages, no unread badges, no "you missed". Counters only count up.

---

## 2. Environment and models

### 2.1 New environment variables

```bash
ANTHROPIC_API_KEY=            # all LLM features. Personal key scoped to a SINGLE workspace,
                              # so no anthropic-workspace-id header is needed. Do not add one.
OPENAI_API_KEY=               # speech-to-text only (§6.2)
MAX_AI_USD_PER_DAY=1.00       # hard daily ceiling for all AI + STT spend
```

Add these to `lib/env.ts` as **optional**. When a key is missing, the related AI features show "AI is off (no key)" and the manual flows and templates work.

### 2.2 Model roles (`lib/ai/models.ts`)

One constant per role, with per-million-token (or per-minute) prices:

- `FAST`: a small, fast Claude model (Haiku class). Used for capture parsing, stuck coach, break-it-down, plan check and notifications.
- `SMART`: a stronger Claude model (Sonnet class). Used for how-to-proceed and the review copilot.
- `STT`: OpenAI's current speech-to-text model.

Confirm the exact current model IDs against the providers' model lists at build time and record them in `docs/VERIFY.md`. If a model ID is rejected, fail loudly with the provider's model-list URL. Never silently fall back to another model.

---

## 3. Data model changes

Two migrations: `0003_v2.sql` (§3.1–3.5) and `0004_ai_notifications.sql` (§3.6). RLS "own rows" policies on every new table, as in v1. Regenerate `lib/supabase/database.types.ts` after each.

### 3.1 Tracks become a table

```sql
create table tracks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id),
  name           text not null check (char_length(name) between 2 and 40),
  description    text,
  position       int  not null default 0,
  status         text not null default 'active' check (status in ('active','archived')),
  runs_bets      boolean not null default false,   -- 6-week bets with gates (was: Build only)
  archive_reason text,
  archived_at    timestamptz,
  created_at     timestamptz not null default now(),
  check (status <> 'archived' or archive_reason is not null)
);
create unique index tracks_unique_active_name on tracks (user_id, lower(name)) where status = 'active';
```

- Seed for every existing user, in this order: **Cash**, **Build** (`runs_bets = true`), **Signal**, **Family business**.
- Add `items.track_id uuid references tracks(id)`. Backfill it from the old `items.track` enum by name. Make it `not null`, then drop the old `track` column, the old partial index and the `track` enum type.
- Recreate the rule: `create unique index one_live_item_per_track on items (user_id, track_id) where status = 'live';`
- The v1 checks `build_needs_gates` and `live_build_needs_gate_date` referenced the enum. Replace them with a **trigger** on `items` (insert/update): if the item's track has `runs_bets = true` and the item is live, `gates` and `cycle_ends_on` must be set. Mirror this in `lib/rules.ts`.
- **Active-track cap:** add `settings.max_active_tracks int not null default 4 check (max_active_tracks between 1 and 6)`. Add a trigger on `tracks` rejecting creating or re-activating a track beyond the cap. Mirror it in `lib/rules.ts` with a friendly message.
- **Archiving a track** requires a reason, and its live item becomes `parked` (reason "track archived", review in 30 days). Tracks are never deleted.

### 3.2 Steps

```sql
create table steps (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id),
  item_id    uuid not null references items(id),
  position   int  not null,
  text       text not null check (char_length(text) between 3 and 160),
  done_at    timestamptz,
  source     text not null default 'manual' check (source in ('manual','ai')),
  created_at timestamptz not null default now()
);
create index on steps (item_id, position);
alter table plans add column step_id uuid references steps(id);
```

### 3.3 Blocks and the ramp

```sql
create table blocks (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id),
  track_id        uuid references tracks(id),
  item_id         uuid references items(id),
  planned_minutes int  not null default 50 check (planned_minutes between 1 and 120),
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  completed       boolean not null default false
);
alter table settings add column ramp_start_date date not null default current_date;
alter table settings add column ramp_level int not null default 1 check (ramp_level between 1 and 4);
alter table reviews  add column ramp_decision text check (ramp_decision in ('level_up','stay'));
```

The block length UI only offers 25, 50 and 90 minutes; the lower bound of 1 exists for testing. Ramp levels live in code (`lib/ramp.ts`):

| Level | Floor (blocks/day) | Target (blocks/day) |
|---|---|---|
| 1 | 2 | 4 |
| 2 | 3 | 6 |
| 3 | 4 | 8 |
| 4 | 5 | 9 |

A weekday "hits the floor" when completed blocks ≥ floor. Level-up is **suggested** in the weekly review when the floor was hit on ≥ 4 of the last 5 weekdays; the owner decides. Weekends never count against anything.

Add `'block_timer'` to the `notifications.kind` check constraint. Starting a block inserts a notification at `started_at + planned_minutes`: "Block done. Log what moved?"

### 3.4 AI tables

```sql
create table ai_calls (
  id            bigserial primary key,
  user_id       uuid not null references auth.users(id),
  feature       text not null check (feature in
                  ('capture_parse','stt','stuck','breakdown','proceed','plan_check','review','notify')),
  model         text not null,
  input_tokens  int,
  output_tokens int,
  audio_seconds int,
  usd           numeric(10,5) not null default 0,
  latency_ms    int,
  ok            boolean not null,
  error         text,
  created_at    timestamptz not null default now()
);
create index on ai_calls (user_id, created_at desc);

create table captures (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id),
  source           text not null check (source in ('voice','text')),
  mode             text not null default 'general' check (mode in ('general','evening')),
  transcript       text not null,
  duration_seconds int,
  created_at       timestamptz not null default now()
);

create table proposals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id),
  capture_id  uuid not null references captures(id) on delete cascade,
  kind        text not null check (kind in
                ('log_entry','create_item','add_step','complete_step','create_plan',
                 'complete_plan','park_item','suggest_track')),
  payload     jsonb not null,
  quote       text not null,
  status      text not null default 'pending' check (status in ('pending','accepted','edited','rejected','expired')),
  result_id   uuid,
  resolved_at timestamptz,
  created_at  timestamptz not null default now()
);

create table ai_drafts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id),
  kind       text not null check (kind in ('proceed','review')),
  ref_id     uuid,
  content    jsonb not null,
  created_at timestamptz not null default now()
);
```

### 3.5 Stuck events

```sql
alter table stuck_events add column item_id uuid references items(id);
alter table stuck_events add column ai_message text;
alter table stuck_events add column ai_options jsonb;
alter table stuck_events add column chosen_option int;
```

### 3.6 AI notifications (`0004_ai_notifications.sql`)

```sql
alter table notifications add column ai_title        text;
alter table notifications add column ai_body         text;
alter table notifications add column ai_status       text check (ai_status in ('ok','fallback','skipped'));
alter table notifications add column ai_generated_at timestamptz;
alter table settings add column notification_language text not null default 'auto'
  check (notification_language in ('auto','en','tr'));
alter table settings add column ai_notifications boolean not null default true;
```

---

## 4. Phase 1 — Tracks, steps, ramp (no AI)

### 4.1 Tracks (`/tracks`)
- Active tracks in `position` order. Each shows its live item, the item's next step, and parked items (collapsed).
- **Add track:** name, description, and a "runs 6-week bets" toggle. Blocked by the cap with an "archive one first" picker.
- **Edit** name, description and toggle. **Reorder** with up/down buttons (no drag-and-drop).
- **Archive:** requires a reason and parks the live item. Archived tracks are listed at the bottom and can be restored (the cap still applies).

### 4.2 Steps
- On an item: an ordered list with add, edit, reorder (up/down) and mark done.
- Everywhere else, show **only the next undone step**, plus "+N more" as plain text.
- **Make it a plan** on a step opens the if-then plan form prefilled and links `plans.step_id`.
- Marking a step done offers "Log it?", which prefills the log's "moved forward" field.

### 4.3 Today screen (phone first)
1. **Ramp line:** "Level 1 · floor 2 · target 4 · today 1 block". A quiet check mark when the floor is reached; nothing is shown when it isn't.
2. **Tracks** (up to the cap): track name, live item, next step, and a **Start block** button.
3. **Today's plans**, as in v1.
4. **Pending proposals:** "3 suggestions waiting" as plain text linking to the capture review. No badge.
5. **I'm stuck** button, as in v1.
6. **Mic button**, fixed at the bottom centre of every app page, thumb-sized.

### 4.4 Blocks
- **Start block** opens a sheet: 25/50/90 minutes (default 50), linked to the track and item. An on-screen countdown runs, and a `block_timer` notification fires at the end.
- **Finish** → `completed = true`. **Stop early** → saved with `completed = false`, and nothing implies failure.

### 4.5 Acceptance
- Migration applied to production; seeded tracks exist; any pre-existing items keep their track.
- Tests cover: the track cap trigger message, the bets-track gate rule, one-live-per-track with `track_id`, and the ramp floor-hit and level-up eligibility.
- Archiving a track parks its live item. Adding a track beyond the cap is blocked with the picker.
- A block with `planned_minutes = 1`, created in a test or via SQL, fires its notification.

---

## 5. AI foundation (`lib/ai/`)

- `client.ts`: a thin wrapper for the Anthropic SDK and the STT provider. Every call gets a timeout (8 s for notifications, 15 s for other FAST calls, 45 s for SMART), one retry on invalid JSON (with the validation error appended, except for notifications, which fall back immediately), zod validation, and an `ai_calls` row with tokens, cost and latency.
- **Budget check** before every call: if today's `sum(usd)` in `ai_calls` ≥ `MAX_AI_USD_PER_DAY`, skip the call and fall back.
- `context.ts`: `buildContextPack(userId)` returns compact JSON containing:
  - now, local date, time and weekday in the owner's time zone
  - active tracks (id, name, runs_bets)
  - live items (id, title, track, why)
  - the next 3 undone steps per live item
  - open plans for the next 7 days
  - the last 7 days of log entries (moved_forward only)
  - parked item titles
  - morning and evening times

  Target: under 2,500 tokens. Never include push subscriptions, emails or secrets.
- `prompts/*.ts`: one file per feature, each exporting its system prompt and JSON schema.
- `temperature: 0` everywhere, except the stuck coach (0.4) and notifications (0.3).
- **Settings:** show AI spend today and this month from `ai_calls`, plus the last 10 AI calls (feature, cost, ok/error).

---

## 6. Phase 2 — Capture (voice and text)

### 6.1 Recording (client)
- The mic button opens `/capture`: tap to start and stop, a visible timer, and a hard stop at **3:00**. Use `MediaRecorder` (iOS Safari produces `audio/mp4`). Also offer a **Type instead** textarea.
- `/capture?mode=evening` shows the hint "Tell me about your day and tomorrow's first step." It is opened by the evening notification (§9.3).
- On stop: POST the audio as `FormData` to `POST /api/capture` (route handler, Node runtime, `maxDuration = 60`). Reject over 4 MB (Vercel's body limit is 4.5 MB). Show "Listening back…" while processing.
- Request microphone permission from the tap handler.

### 6.2 Transcription (server)
- Use OpenAI's current speech-to-text model with the audio passed in memory and **no language parameter**. The owner mixes Turkish and English, and forcing one language hurts mixed speech. Put STT behind an `SttProvider` interface.
- Discard the audio buffer after the call. Nothing is written to Storage or disk.
- Save `captures` (transcript, duration, mode). Log the cost in `ai_calls` (`feature = 'stt'`, `audio_seconds`).

### 6.3 Parsing into proposals (FAST)

Input: the transcript, the capture mode and the context pack. System prompt essentials:

```
You turn what the owner said into structured suggestions for his planning app. You never invent anything he didn't say.

Rules:
- Every proposal MUST include "quote": the exact words from the transcript it is based on, copied verbatim.
- Keep his language: if he spoke Turkish, write Turkish; if mixed, keep his wording.
- Match items, steps and plans to existing ones in the context by id when he refers to them. Only propose create_item when nothing existing fits.
- Resolve relative times ("tomorrow morning", "Thursday", "yarın sabah") using the local date/time in the context. "Morning" with no time = his morning_time.
- A plan needs a concrete action. If he only expressed an intention with no time, propose add_step instead of create_plan.
- Past tense about work done today = log_entry. Several things done = one log_entry per distinct thing, max 5.
- In evening mode: prefer log_entry; if he mentions what he'll do first tomorrow, put it in first_step of the most relevant log_entry.
- Only propose suggest_track if he clearly describes a new, ongoing area of his life that fits no existing track.
- If nothing actionable was said, return an empty list.
```

Output schema:

```json
{
  "proposals": [
    { "kind": "log_entry",     "quote": "...", "payload": { "moved_forward": "...", "learned": null, "first_step": null, "item_id": "uuid|null" } },
    { "kind": "create_item",   "quote": "...", "payload": { "track_id": "uuid", "title": "...", "why": null } },
    { "kind": "add_step",      "quote": "...", "payload": { "item_id": "uuid", "text": "..." } },
    { "kind": "complete_step", "quote": "...", "payload": { "step_id": "uuid" } },
    { "kind": "create_plan",   "quote": "...", "payload": { "trigger_at_local": "2026-09-27T09:00", "trigger_place": null, "action": "...", "item_id": "uuid|null", "step_id": "uuid|null" } },
    { "kind": "complete_plan", "quote": "...", "payload": { "plan_id": "uuid" } },
    { "kind": "park_item",     "quote": "...", "payload": { "item_id": "uuid", "reason": "...", "review_on": "YYYY-MM-DD" } },
    { "kind": "suggest_track", "quote": "...", "payload": { "name": "...", "description": "..." } }
  ]
}
```

**Post-validation in code (do not trust the model):**
- Drop any proposal whose `quote` isn't found in the transcript. Compare case-insensitively, with whitespace and punctuation normalised.
- Drop any proposal referencing an id not in the context pack.
- Convert `trigger_at_local` to UTC in the owner's time zone. Drop plans in the past.
- Validate every payload with the same zod schemas the manual forms use.
- Keep at most 12 proposals.

### 6.4 Review screen (`/capture/[id]`)
- The transcript at the top (collapsible), then one card per proposal: a kind label, the proposed content (editable inline), and the quote in muted text.
- Per card: **Accept**, **Edit then accept** (status `edited`), **Discard**. An **Accept all** button at the top.
- Accepting calls the normal server action. On a rule conflict (for example, a live item already exists on that track), open the standard v1 park/swap dialog, then retry.
- `suggest_track`, when accepted, opens the Add track sheet prefilled (the cap applies).
- The tick marks pending proposals older than 7 days as `expired`.
- Dropped proposals appear as one line: "Couldn't place 2 things. Check the transcript."

### 6.5 Acceptance
- Unit tests (model mocked): the quote check, unknown-id rejection, local-to-UTC conversion including across midnight, past-plan rejection, the 12-proposal cap, evening mode filling `first_step`, and budget fallback.
- On production, a text capture of "Bugün muhasebeciyle konuştum, yarın sabah 9'da teklifi hazırlayacağım" produces a `log_entry` and a `create_plan` for tomorrow at 09:00, each with a quote.
- A voice capture from the iPhone produces proposals, and no audio exists in Storage or on disk afterwards.

---

## 7. Phase 3 — Coaching

### 7.1 Stuck coach (`/stuck`, FAST, temperature 0.4)
Flow: feeling (v1) → **which item?** (live items, or "something else" with free text) → forgiveness line (v1, unchanged) → AI message and 3 options → tap one to start the 10-minute timer (v1). **Write my own** is always available.

Output:

```json
{ "message": "<= 60 words", "options": ["<= 15 words each, doable in 10 minutes, verb-first"], "distress": false }
```

Instructions per feeling (in the prompt):
- `overwhelm`: narrow the choice. Three concrete first moves drawn from his actual steps.
- `fear`: lower the bar. Describe what a rough-but-done version looks like, then three ways to produce a rough version in 10 minutes.
- `no_conviction`: turn doubt into a test. Three 10-minute actions that would produce evidence (ask someone, check one fact, draft one message).
- Tone: calm and direct. No clichés, no exclamation marks, no praise, and never tell him how he feels.

**Distress guard:** `distress: true` if his text suggests hopelessness, self-harm, or distress well beyond work friction. A keyword pre-check in code (Turkish and English) triggers the same path even if the model misses it. On distress: show no options. Show a short, warm message that this sounds heavier than a stuck task, suggest talking to someone he trusts or a professional, and say that if he is in immediate danger he should call **112**.

Save the message, options, chosen option and outcome to `stuck_events`. If AI fails, run the v1 flow unchanged.

### 7.2 Break it down (item page, FAST)
**Help me split this** proposes 3–7 steps: verb-first, ≤ 12 words each, the **first step doable in 10 minutes**, and no duplicates of existing steps. They appear as an editable list (edit, delete, reorder). **Save** inserts them with `source = 'ai'`.

### 7.3 How should I proceed? (item page, SMART)
Input: the item, its track (and gates if it's a bets track), all its steps, the last 14 days of log entries and stuck events linked to it, and the days left in the cycle. Output:

```json
{ "next_move": "<= 30 words", "cheapest_test": "<= 40 words, an action producing real evidence", "question": "<= 20 words", "why": "<= 40 words, referring only to things in the input" }
```

Store it in `ai_drafts`. Buttons: **Add next move as step**, **Make it a plan**, **Dismiss**.

### 7.4 Plan check (plan form, FAST)
On submit, before saving, return `{ "ok": true }` or `{ "ok": false, "issue": "<= 15 words", "suggestion": "same meaning, more concrete" }`. Show **Use suggestion** / **Keep mine**. It never blocks saving, and it's skipped silently if AI is unavailable.

### 7.5 Acceptance
- Tests (model mocked): the distress keyword pre-check routes to the distress screen; break-it-down output is validated (count, length); plan check never blocks saving; every feature falls back when AI is off.
- On production: each of the three feelings produces feeling-appropriate options for a real item.

---

## 8. Phase 4 — Weekly review copilot

### 8.1 Stats in SQL (`lib/review/stats.ts`), deterministic, no AI
For the review week (Monday–Sunday, local time):
- blocks completed per day, the floor per day, weekdays with the floor hit, level-up eligibility
- steps completed, log entries, plans created vs completed, and plan completion rate by time bucket (morning < 12:00, afternoon 12–17, evening > 17)
- stuck events by feeling × track × time bucket, and the share finished after choosing an option
- items created, parked, retired and done; gate reviews due
- `data_days`: distinct days with any activity since the first log entry ever

Each stat has a stable key (for example `plans.completion.morning`).

### 8.2 Copilot draft (SMART)
Input: the stats JSON, the week's log entries (moved_forward and learned), next week's plans if any, and the ramp state. Output:

```json
{
  "summary": "<= 80 words",
  "patterns": [{ "text": "<= 30 words", "stat_keys": ["plans.completion.morning"] }],
  "plan_challenges": [{ "plan_ref": "...", "issue": "...", "suggestion": "..." }],
  "ramp_note": "<= 25 words",
  "partner_email": "<= 150 words, plain, factual, no praise or judgement"
}
```

**Post-validation:** drop any pattern whose `stat_keys` don't exist, and drop any pattern containing a number not present in the stats it cites.

**Data sufficiency:** if `data_days < 10`, don't request patterns at all. Show: "Patterns start after about two weeks of use. Here are this week's numbers." The summary, ramp note and partner email work from day one.

### 8.3 Review UI changes
- A "Draft ready" panel on step 1 of the v1 wizard. Every part is editable and can be discarded.
- A ramp step showing the eligibility facts, with **Level up** / **Stay**, saved to `reviews.ramp_decision` and `settings.ramp_level`.
- Partner email: the copilot draft appears in an editable box. Completing the review stores the edited version, which the Sunday email then uses. If the review isn't completed by 21:00, the v1 template is sent as before.

### 8.4 Acceptance
- Tests: stats on a fixture week (known expected values); pattern post-validation drops fabricated numbers; `data_days < 10` makes no pattern request; the partner email uses the edited draft when present.
- On production: the review draft works with near-empty data and shows the sufficiency message.

---

## 9. Phase 5 — AI-written notifications

### 9.1 Scope
The three kinds the owner relies on, **morning**, **plan** and **evening**, get their title and body written by FAST from real data. There are no new kinds and no extra sends; only the wording changes. The one exception goes the other way: the evening notification is **skipped** when there's nothing useful to ask (§9.3). All other kinds (`review`, `stuck_timer`, `block_timer`, `gate_due`, `park_review`) keep their templates.

### 9.2 Rules
1. **Never delay a notification for AI.** If the AI text isn't ready at `fire_at`, send the template.
2. **Facts from code, words from the model.** Any digit in the AI title or body must appear in the input facts; otherwise use the template.
3. **Length:** title ≤ 40 characters, body ≤ 170 characters. Over-length → template.
4. **Tone:** calm, direct, specific. No exclamation marks, no praise, no guilt, no "you missed", no streak language, no emoji. On zero-activity days, neutral wording only. Output containing `!` → template.
5. **Language:** follow the language of the owner's own text in the input (plan actions, steps, log entries; for mixed input, the most recent text he wrote), unless `settings.notification_language` is `en` or `tr`.
6. **Any failure** (timeout, invalid JSON, budget reached, validation) → template, logged in `ai_calls` with `ok = false`.

### 9.3 Content per kind

**Morning.** Facts:
- `first_step` from the most recent log entry, if written in the last 36 hours
- today's plans in time order (max 3)
- ramp level, floor and target
- live items with their next step (max 4)
- gate-due and park-review flags for today

Lead with, in priority order: `first_step` → the earliest plan → the next step of the first bets-track item.

Example: title `Start with the offer draft`, body `You set this last night. Floor today: 2 blocks. Plans: 10:00 call with the accountant, 15:00 football post.` Tap → Today.

**Plan.** Facts: the plan (time, place, action), its linked item and step, the item's `why`, whether a stuck event occurred on this item in the last 7 days, and the next plan today. Restate the if-then and give the smallest concrete first move (≤ 10 words), taken from the step or action and never invented beyond the input.

Example: title `10:00 · Draft the consulting offer`, body `First move: open last week's notes and write the opening paragraph. 10 minutes is enough to start.` Tap → the plan page with **Start 10 minutes**.

**Evening.** Facts: blocks completed today vs floor, steps completed today (texts, max 3), plans done and not done today, whether today's log exists and whether it has a `first_step`.
- Log written **with** `first_step` → **skip**: mark the row sent with `ai_status = 'skipped'` and no push.
- Log written, **no** `first_step` → ask only for tomorrow's first step.
- No log yet → name what the data shows moved today and ask for the three lines.
- Zero activity → `Quiet day. One line about anything that moved?`

Example: title `Two things moved today`, body `Offer draft started, accountant called. 2 of 2 blocks. Three lines, and tomorrow's first step?` Tap → `/capture?mode=evening`.

### 9.4 Tick changes (`/api/tick`)
Insert a **compose** step between materialise and claim. Do not change materialise.
1. Select unsent rows with `kind in ('morning','plan','evening')`, `ai_status is null`, and `fire_at` between now and now + 10 minutes, ordered by `fire_at`, limit 5. Skip this step if `settings.ai_notifications = false`.
2. For each row, sequentially: build facts (`lib/notify/facts.ts`), call FAST (8 s timeout), validate (§9.2), then write `ai_title`, `ai_body`, `ai_generated_at` and `ai_status` (`ok`, `fallback` or `skipped`). Stop composing once the tick has used 35 seconds; the rest are picked up next minute.
3. **Send** uses `ai_title`/`ai_body` when `ai_status = 'ok'`, otherwise the template. Rows with `ai_status = 'skipped'` are marked sent without a push.

Plans created less than 10 minutes before their trigger are composed on the next tick if time allows; otherwise the template goes out.

Code: `lib/ai/prompts/notify.ts`, `lib/notify/facts.ts` (pure, unit-tested), `lib/notify/compose.ts`.

### 9.5 Settings additions
- **AI-written notifications** toggle (`ai_notifications`, default on). Off means v1 templates only and no AI calls.
- **Notification language:** Auto / English / Türkçe.
- **Preview** buttons for the morning and evening notifications: compose from current data and show the text on screen. A **Send as test push** option next to each.
- A note: "Notification text appears on your lock screen. To hide it, set Shipped's previews to 'When unlocked' in iOS Settings → Notifications."

### 9.6 Acceptance
- Tests (model mocked): morning prefers `first_step` over plans; the evening skip rule; the zero-activity path; over-length, unknown-digit and `!` each fall back to the template; an AI failure or unfinished compose never delays a send; `skipped` rows send nothing; with `ai_notifications = false`, no AI calls are made.
- On production: the preview buttons show sensible text from real data. A plan created 15 minutes ahead arrives on the iPhone on time with AI-written text, and an `ai_calls` row with `feature = 'notify'` exists.

---

## 10. Build order

Build and deploy in sequence without pausing, except to collect what's needed in V0.

- **V0 — Checklist and prerequisites.** In one message, ask the owner for: the Anthropic API key (personal, single-workspace) and the OpenAI API key. Check whether the maintenance pass is done (`.vercelignore` excludes `.claude/` and `tsconfig.tsbuildinfo`; the code is in a private GitHub repo named `shipped`, not connected to Vercel). If not, finish it in ≤ 15 minutes: scan for committed secrets before any push, and stop to report if one is found. Add the keys to Vercel production and `.env.local`.
- **V1 — Phase 1:** migration `0003_v2.sql`, tracks, steps, blocks, ramp, Today layout. Deploy.
- **V2 — AI foundation + Phase 2 capture.** Deploy.
- **V3 — Phase 3 coaching.** Deploy.
- **V4 — Phase 4 review copilot.** Deploy.
- **V5 — Phase 5 AI notifications:** migration `0004_ai_notifications.sql`, compose step, settings. Deploy.
- **V6 — Verify:**
  - Run every acceptance check in §4.5, §6.5, §7.5, §8.4 and §9.6.
  - Run the Supabase security and performance advisors and fix anything new (ignore "leaked password protection"; the app uses magic links).
  - Confirm `ai_calls` rows exist for each feature, with costs.
  - Confirm the tick is still healthy: the last 10 responses are 200 with sensible counts.
  - Update README, ARCHITECTURE.md (add one diagram for the AI flow), GLOSSARY.md, RUNBOOK.md (add an "AI is failing / over budget" section) and `docs/VERIFY.md` (model IDs used).

**Final report to the owner (short):**
1. What's live: a checklist per phase.
2. A 60-second "try this first" tour: add Family business items → speak one brain dump → accept proposals → start a block → preview the morning notification → try the stuck coach once.
3. Anything needing his action or verification on the iPhone.
4. AI cost so far.

---

## 11. Out of scope for v2

- Preview environment and GitHub → Vercel auto-deploys (do these once there's real data to protect).
- The login `shouldCreateUser` guard (decided against; dashboard signups are disabled).
- Native app, multi-user signup, billing.
- Notification kinds beyond `block_timer`, and AI wording for any kind other than morning, plan and evening.
- Any AI that writes data without the owner's confirmation.
