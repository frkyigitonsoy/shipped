# Shipped

A phone-first web app that runs the **Evidence Over Eureka** framework and nudges you at the right moments, so that starting is easier than not starting.

- **Three tracks, one live item each:** cash, build, signal. Everything else is parked with a review date or retired with a lesson.
- **If-then plans** that become notifications. "If 07:30 at my desk, then I open the draft."
- **A shipped log** whose only prominent number is the total, and it only goes up.
- **An "I'm stuck" button:** name the feeling, read your forgiveness line, shrink the step to 10 minutes, start a timer.
- **A Sunday review** (WOOP per track), **6-week bets** with continue/kill gates, and a **weekly email to an accountability partner**.
- **v2:** tracks you manage (add, reorder, archive), **steps** on each item, **focused blocks** (25/50/90 min) with a gentle **ramp**, **voice capture** that turns what you say into suggestions you accept one by one, a **stuck coach**, "help me split this" and "how should I proceed?", a **review copilot** whose numbers all come from code, and **notifications worded from your real data**. AI only ever suggests; nothing is written without your tap.

No streaks, no scores, no red numbers. It shows progress, never failure.

## Stack

Next.js 16 (App Router, TypeScript, Tailwind) on Vercel · Supabase (Postgres, Auth, pg_cron, pg_net, Vault) · Web Push (VAPID) · Resend · Anthropic (Claude Haiku 4.5, Sonnet 5) · OpenAI speech-to-text · zod · date-fns-tz · vitest. Every choice is explained in [`docs/adr/`](docs/adr/README.md).

## Run it locally

```bash
npm install
cp .env.example .env.local   # then fill it in: docs/SETUP.md
npm run dev                  # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | local server with hot reload |
| `npm test` | unit tests (rules, time zones, scheduler, code boundaries) |
| `npm run typecheck` | TypeScript over the whole project |
| `npm run check` | both of the above; run before every commit |
| `npm run check:docs` | the docs still match the code: every `file:line` in the tour, every ADR, the glossary order |
| `npm run build` | production build (what Vercel runs) |
| `npm run icons` | regenerate the app icons in `public/icons/` and the `app/icon.png` favicon |
| `npm run cron-sql -- <url>` | generate the scheduler SQL with your real secret (SETUP step 7) |
| `npm run vercel-env -- <url>` | copy `.env.local` into Vercel without printing values (SETUP step 4) |

## Read the code

Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (the big picture), then follow [`docs/CODE_TOUR.md`](docs/CODE_TOUR.md) (an ordered path through the files). Unfamiliar word? [`docs/GLOSSARY.md`](docs/GLOSSARY.md).

| Doc | For |
|---|---|
| [SETUP.md](docs/SETUP.md) | from zero to the app on your iPhone, click by click |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | how the pieces fit, with three requests traced end to end |
| [CODE_TOUR.md](docs/CODE_TOUR.md) | a reading path through the codebase |
| [GLOSSARY.md](docs/GLOSSARY.md) | every technical term, in a sentence or two |
| [RUNBOOK.md](docs/RUNBOOK.md) | notifications stopped, AI failing or over budget, rotating secrets, unpausing Supabase |
| [VERIFY.md](docs/VERIFY.md) | the AI model IDs and prices in use, and where they were checked |
| [adr/](docs/adr/README.md) | why each decision was made, and when to revisit it |

Personal, non-commercial use (Vercel Hobby terms).
