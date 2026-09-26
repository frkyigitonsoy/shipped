# Runbook: when something's wrong

Short, practical procedures. Each one starts with the symptom. SQL runs in **Supabase → SQL Editor**; shell commands run in Terminal in the project folder.

---

## Notifications stopped arriving

Work down the chain. The first failing step is your problem:

**1. Is the Supabase project paused?** Free projects pause after 7 days without activity (the every-minute tick normally prevents that). Dashboard shows "Paused" → see *Unpause Supabase* below.

**2. Is the cron job there and active?**
```sql
select jobid, jobname, schedule, active from cron.job;
```
No `shipped-tick` row, or `active = false` → re-run SETUP step 7.

**3. Is cron actually running?** (it should have a row every minute)
```sql
select status, return_message, start_time
  from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'shipped-tick')
 order by start_time desc limit 5;
```
`succeeded` here only means "the HTTP request was queued". The next query tells you what the app answered.

**4. What did `/api/tick` answer?** (kept 6 hours)
```sql
select status_code, timed_out, error_msg, left(content, 200) as body, created
  from net._http_response order by created desc limit 10;
```
| You see | Meaning | Fix |
|---|---|---|
| `200` + `{"materialised":…}` | the scheduler works; the problem is later in the chain | go to 5 |
| `401` | the secret in Vault ≠ Vercel's `TICK_SECRET` | *Rotate the tick secret* below (sets both) |
| `404` | wrong URL in the cron job | re-run SETUP step 7 with the production domain |
| `500` + `scheduler not configured` | a setting is missing or malformed (often a VAPID key pasted with quotes, or public/private swapped) | Vercel → Logs names it; fix it in Vercel, redeploy. Nothing was claimed, so reminders wait instead of being lost |
| `500` / `503` | the app crashed | Vercel → Project → **Logs**, filter `/api/tick` |
| `timed_out = true` | the app took more than 30 s | Vercel logs; usually a cold start, and it retries next minute |
| redirect to vercel.com / `401` with HTML | Deployment Protection on the production domain | Vercel → Settings → Deployment Protection → Standard |

**5. What did the scheduler try to send?** In the app: **Settings → What the scheduler is doing → Last 10** lists the 10 most recent notifications that were due, each with the time it was sent (or "waiting for the next tick") and any error. Or in SQL:
```sql
select kind, dedupe_key, fire_at, sent_at, error from notifications order by fire_at desc limit 20;
```
- `error = 'stale, skipped'`: it was more than 2 hours late (after downtime), so it was skipped on purpose.
- `error` starts with `skipped:`: it was no longer relevant when its minute came (plan already done, timer stopped, gate already decided, parked item already handled, review day changed, or today's first plan fired at the same minute as the morning prompt). Working as intended.
- `error` starts with `db:`: a database lookup failed during that tick. Check Supabase's status and logs; the next tick carries on normally.
- `error` mentions `403`: the VAPID keys changed since the phone subscribed. On the phone, open Shipped from the Home Screen → Settings and tap *Reconnect this device* (it replaces the subscription made with the old key).
- `error = 'no devices'`: no push subscription exists (see 6).

**6. Does the phone have a subscription?**
```sql
select id, left(endpoint, 40) as endpoint, created_at from push_subscriptions;
```
Empty → on the iPhone, open **Shipped from the Home Screen** → Settings → **Enable notifications**. Also check **iOS Settings → Notifications → Shipped** is allowed and Focus mode isn't hiding it.

**7. Send one by hand.** Settings → Notifications on this device → **Send test** (on a device that isn't subscribed, the button reads *Send test notification to my other devices*; either sends to every subscribed device). If that arrives but scheduled ones don't, the problem is in steps 2–5.

## Run the scheduler by hand

Safe to run any number of times: that's the point of ADR 0008. From the project folder:
```bash
curl -s -X POST "https://<your-production-domain>/api/tick" \
  -H "Authorization: Bearer $(grep '^TICK_SECRET=' .env.local | cut -d= -f2)"
```
You get `{"materialised":N,"sent":N,"failed":N}` (the same three numbers plus `ms`, the run's duration, appear as one JSON line in Vercel's logs). Run it twice: the second run should say `"sent":0` unless something new became due in between.

## Check cron is healthy (weekly habit)

```sql
-- failures in the last day
select count(*) filter (where status <> 'succeeded') as failed_runs, count(*) as runs
  from cron.job_run_details where start_time > now() - interval '1 day';
-- is the cron scheduler process alive?
select pid, state from pg_stat_activity where application_name ilike 'pg_cron scheduler';
```

## Keeping local env in sync

**Environment drift** is the same code behaving differently in two places because their settings differ. Shipped's settings exist twice: `.env.local` on your Mac and the Production variables in Vercel. Copying goes **one way only**: `.env.local` is the source of truth (ADR 0013).

1. Change the value in `.env.local`.
2. `npm run vercel-env -- https://shipped-gamma.vercel.app` copies every variable to Vercel without printing it. It swaps your local `NEXT_PUBLIC_APP_URL` (`http://localhost:3000`) for the production URL, the one intended difference.
3. Redeploy: `npx vercel@latest deploy --prod`. `NEXT_PUBLIC_*` values are baked in at build time.
4. Check the names: `npx vercel@latest env ls production`. Values show as hidden; that's expected.

- **Never run `vercel env pull` over `.env.local`.** Vercel stores production values as *sensitive*. A production pull writes the literal text `[SENSITIVE]` instead of each secret, and the default pull (the empty Development environment) brings back only `VERCEL_OIDC_TOKEN`. Either way your local keys are gone (both checked on 26 Sep 2026).
- **`.env.local` is the only readable copy of your secrets.** Keep a copy in your password manager. If it's ever lost, don't try to recover the values: rotate every secret (next section).

## Rotate secrets

Rotate when a secret may have leaked (pasted somewhere, committed, shown on screen), or yearly.

**Tick secret** (three places must match: `.env.local`, Vercel, Vault):
```bash
# 1. new value into .env.local (replaces the TICK_SECRET line; prints nothing)
sed -i '' "s/^TICK_SECRET=.*/TICK_SECRET=$(openssl rand -hex 32)/" .env.local
# 2. Vercel, then redeploy
npm run vercel-env -- https://<your-production-domain>
npx vercel@latest deploy --prod
# 3. Vault: regenerate the SQL and run it in the SQL Editor (it updates the secret in place)
npm run cron-sql -- https://<your-production-domain>
```
Between steps 2 and 3, ticks get `401`s for a minute. That's harmless.

**Supabase secret key:** Supabase → Project Settings → API Keys → **Create secret key** → put it in `.env.local` → `npm run vercel-env -- …` → redeploy → only then **delete the old key** in Supabase.

**VAPID keys** (push): `npx web-push generate-vapid-keys` → update both keys in `.env.local` → `npm run vercel-env -- …` → redeploy → **on every device, open Shipped from the Home Screen → Settings → tap *Reconnect this device*** (or *Enable notifications*, if that's the button shown). Until then, old subscriptions are tied to the old key and fail (usually with 403); only ones the push service reports gone (404/410) are removed automatically.

**Resend API keys** (there are two):
- `shipped-app` (partner email): Resend → API Keys → create new → `.env.local` → `npm run vercel-env -- …` → redeploy → delete the old key in Resend.
- `supabase-smtp` (login emails): Resend → API Keys → create new → paste it as the **Password** in Supabase → Authentication → Emails → SMTP Settings → **Save** → delete the old key in Resend. No redeploy needed.

## Unpause Supabase (free tier, after 7 idle days)

1. Supabase dashboard → the project shows **Paused** → **Restore project**. It takes a few minutes.
2. The cron job resumes by itself. Check with the queries in *Notifications stopped* → steps 2–4.
3. Anything scheduled during the pause that's now more than 2 hours old is skipped on purpose (`stale, skipped`).

Why it happened: nothing called the database for 7 days, usually because the tick was failing *before* reaching Supabase (e.g. the Vercel project was deleted or the domain changed).

## Login emails

Login emails go Supabase → Resend (custom SMTP, SETUP 2.6) → your inbox.

- **Nothing arrives.** Open **Resend → Emails**: every send is listed with its status.
  - *A send that failed with a 403 about testing emails:* the sender is still `onboarding@resend.dev`, which only delivers to your Resend account's address. Either you asked for a code for a different email (use your Resend account's address), or Resend refuses the test sender over SMTP altogether. Both are fixed by verifying a domain (SETUP step 3) and using it as the sender in Supabase's SMTP Settings.
  - *No send listed at all:* Supabase never reached Resend. Check **Supabase → Authentication → Emails → SMTP Settings** (host `smtp.resend.com`, port `465`, username `resend`, and the `supabase-smtp` key hasn't been deleted in Resend). **Supabase → Logs → Auth** shows the SMTP error. An authentication error there with the right key means the key's permission is too narrow: make a Full access key.
- **The login page says Supabase's built-in email "only sends to members of your Supabase organisation"**: that's Supabase's `email_address_not_authorized`, which means custom SMTP is switched off. Turn it back on (SETUP 2.6 b.).
- **"Too many emails in a short time…"** (Supabase's 429): with custom SMTP the limit is 30 emails an hour, and one per address every 60 seconds. Wait a minute; your last code still works. The numbers are under **Authentication → Rate Limits**.
- **Editing a template says "Set up custom SMTP to edit templates".** Free-plan projects created since June 2026 can only edit templates with custom SMTP on. Do SETUP 2.6 b. first.
- **The link opens Safari and doesn't log in the Home Screen app.** Expected (ADR 0004). Type the code in the app instead.
- **"That login link didn't work here".** The link has expired or was already used (typing the code from the same email also uses up its link). If the SETUP 2.6 template edit was skipped, Supabase's default link also fails in a different browser from the one that asked. Either way, use the code: enter your email to get a fresh one. If it happens every time, check that click tracking is off in Resend (Domains → your domain → Configuration): tracking rewrites links, which breaks one-time login links.

## Check the rules in SQL (the database layer of spec §2)

Run **`supabase/tests/selftest.sql`**: open it, copy everything, paste into Supabase → SQL Editor → Run.

It creates two throwaway users, then acts as each of them, as a logged-out visitor, and as the scheduler. It tries every forbidden write, records what Postgres answered, and finally raises an error **on purpose**. An error inside a `do $$ … $$` block undoes everything the block did, so nothing is kept, not even the test users.

You'll see a red error whose message is the report: 32 numbered lines (01–31, plus 01b). Every line should say `rejected …` or match its `(expect …)`. A line ending in `(BAD)` means a rule is broken: stop and investigate before using the app.

What it covers:

| Lines | Rule |
|---|---|
| 01, 01b | the signup trigger creates a settings row and the four default tracks |
| 02–03 | one live item per track (partial unique index, `23505`) |
| 04–07 | parking/retiring requirements (CHECK constraints) and live bets needing gates and a gate date (the `items_guard` trigger), all `23514` |
| 08 | no deletes for users (spec rule 6, `42501`) |
| 09–10 | RLS: you can't see or write other users' rows |
| 11 | composite foreign key: no linking to another user's item (`23503`) |
| 12–17 | the scheduler's tables: users can add plan/timer reminders and move unsent ones, but can't mark anything sent, write the weekly-email guard, or call the claim function |
| 18–19 | push endpoints only on real push services; time zones must exist |
| 20 | a logged-out request is refused outright |
| 21–22 | the atomic claim hands a notification out exactly once |
| 23 | the active-track cap (`tracks_guard`) |
| 24–25 | same-user links for tracks and steps (composite foreign keys, `23503`) |
| 26–27 | a track with a live item can't be archived; tracks are never deleted |
| 28–29 | the AI cost log refuses negative costs and user-chosen ids |
| 30–31 | users can add block timers; a logged-out request can't read tracks |

Run it after any new migration. (It also briefly claims any *real* due notifications, and the rollback un-claims them, so avoid running it at 09:00 sharp.)

## AI is failing / over budget

Every AI feature degrades to the v1 way with one line of text (ADR 0017), so nothing blocks. To see why:

1. **Settings → AI**: today's and this month's spend, and the last 10 calls with `ok` or the error.
2. The errors, and what to do:
   - **"budget reached"**: today's spend hit `MAX_AI_USD_PER_DAY` (default $1). It resets at your local midnight. To raise it: change it in `.env.local`, then `npm run vercel-env -- https://shipped-gamma.vercel.app` and redeploy.
   - **"the Anthropic key was refused (401)"** or no calls at all with "AI is off (no key)": the key is missing, revoked or out of credit (console.anthropic.com → Billing). Put a new one in `.env.local`, copy it to Vercel, redeploy.
   - **"Model … was rejected (404)"**: a model was retired. Check docs/VERIFY.md and the model list it links, update `lib/ai/models.ts`, deploy. The code never switches models by itself.
   - **"timeout"** now and then: normal under load; the template or manual flow took over. Many in a row: check status.anthropic.com.
   - **"invalid: …"**: the model's answer failed a check (a number not in the facts, too long, an exclamation mark). The fallback was used; nothing to do unless it's constant.
   - **Speech-to-text failures**: the OpenAI key (platform.openai.com → Billing), or a recording format the phone produced that OpenAI refused. Typing always works.
3. To switch AI wording off for notifications only: Settings → AI-written notifications. To switch every AI feature off: remove `ANTHROPIC_API_KEY` from Vercel and redeploy.
4. Raw rows: SQL Editor → `select feature, ok, error, usd, created_at from ai_calls order by created_at desc limit 50;`

## Strange files named "… 2.ts" (iCloud)

**Symptom:** files like `routes.d 2.ts` or `server/app 2` appear, TypeScript complains about "duplicate identifier", or `npm install` is slow.

**Cause:** the project sits in a folder that iCloud Drive syncs (your Desktop is synced: *System Settings → Apple Account → iCloud → Drive → Desktop & Documents Folders*). When a tool rewrites files quickly (`next build`, `npm install`), iCloud sometimes keeps both versions and renames one "… 2". The build output (`.next/`) and `node_modules/` also get uploaded to iCloud for no benefit.

**Quick fix:** delete the generated folder, which is always safe because it's rebuilt: `rm -rf .next`.

**Real fix (recommended):** move the project out of iCloud, e.g. to a `~/Developer` folder:
```bash
mkdir -p ~/Developer
mv "$HOME/Desktop/App Studio./shipped" ~/Developer/shipped
cd ~/Developer/shipped && rm -rf .next node_modules && npm install
```
Git history, `.env.local` and the Vercel link (`.vercel/`) move with the folder. Nothing on Supabase or Vercel needs to change.

## Deploy and roll back

- Deploy: `npm run check`, commit, `git push` (the GitHub backup), then `npx vercel@latest deploy --prod`.
- **Deploy shows "Blocked"**, or Vercel emails "<address> attempted to deploy … but they're not a member of the team": since the GitHub remote exists, the CLI sends the commit's author email, and on the free plan only the account owner may deploy. The author email must be your Vercel account's (`git config user.email`, set for this repo). Fix it, make a new commit, deploy again.
- Roll back to the previous version: Vercel → Project → **Deployments** → the last good one → **⋯ → Promote to Production** (or `npx vercel@latest rollback`).
- A database change is never rolled back by a Vercel rollback. Schema changes go in a new migration file with the next unused number (today `supabase/migrations/0003_…sql`), written so the previous app version still works with them.
