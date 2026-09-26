# Architecture Decision Records

An **ADR** (Architecture Decision Record) is a short note written when a real choice is made: what the situation was, which options were on the table, what we picked and what it costs us. The point is not to be right forever. The point is that future-you can see *why*, and knows what new fact would justify changing it.

Each ADR uses the same five headings:

1. **Context**: the situation and the forces at play.
2. **Options considered**: at least two, each with its trade-offs.
3. **Decision**: what we chose.
4. **Consequences**: what gets easier, what gets harder, what we must now remember.
5. **What would make us revisit this**: the concrete signal that the decision has expired.

ADRs are never deleted. If a decision changes, write a new ADR that "supersedes" the old one, and add a line to the old one pointing at the new one.

| # | Decision | Status |
|---|---|---|
| [0001](0001-pwa-vs-native.md) | A PWA, not a native iOS app | Accepted |
| [0002](0002-nextjs-full-stack.md) | Next.js full-stack, not a separate frontend and backend | Accepted |
| [0003](0003-supabase-postgres.md) | Supabase (Postgres) as the one data store | Accepted |
| [0004](0004-magic-link-auth.md) | Magic link + one-time code, not passwords or OAuth | Accepted |
| [0005](0005-rls-and-service-role.md) | Row-level security everywhere; the service role only in the scheduler | Accepted |
| [0006](0006-one-live-item-three-layers.md) | "One live item per track" enforced in three layers | Accepted |
| [0007](0007-scheduling-pg-cron.md) | Scheduling with pg_cron, not Vercel Cron or a queue | Accepted |
| [0008](0008-idempotent-notifications.md) | Idempotent notifications: dedupe key + atomic claim | Accepted |
| [0009](0009-utc-storage-local-display.md) | Store UTC, display local time | Accepted |
| [0010](0010-server-actions-vs-api-routes.md) | Server actions for the UI, one API route for the scheduler | Accepted |
| [0011](0011-web-push-vapid.md) | Web Push with VAPID | Accepted |
| [0012](0012-testing-strategy.md) | Testing strategy: what is tested and what is not | Accepted |
| [0013](0013-deploy-with-vercel-cli.md) | Deploying with the Vercel CLI from this folder | Accepted |
| [0014](0014-data-model-additions.md) | Additions to the spec's data model | Accepted |
| [0015](0015-tracks-as-data.md) | Tracks become rows, not a fixed list | Accepted |
| [0016](0016-steps-blocks-ramp.md) | Steps, focused blocks and the ramp | Accepted |
| [0017](0017-ai-proposals-one-write-path.md) | AI proposes, the owner decides, and one path writes | Accepted |
| [0018](0018-voice-capture-no-audio-kept.md) | Voice capture, transcribed in memory, never stored | Accepted |
| [0019](0019-coaching-guardrails.md) | Coaching that suggests, with a distress guard | Accepted |
| [0020](0020-review-copilot-facts-from-code.md) | The review copilot: facts from code, words from the model | Accepted |
| [0021](0021-ai-notification-wording.md) | AI wording for notifications, composed ahead and never waited for | Accepted |
