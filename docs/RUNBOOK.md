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
| `500` / `503` | the app crashed | Vercel → Project → **Logs**, filter `/api/tick` |
| `timed_out = true` | the app took more than 30 s | Vercel logs; usually a cold start, and it retries next minute |
| redirect to vercel.com / `401` with HTML | Deployment Protection on the production domain | Vercel → Settings → Deployment Protection → Standard |

**5. What did the scheduler try to send?** In the app: **Settings → Recent notifications** shows the last 10 with `sent at` and any error. Or in SQL:
```sql
select kind, dedupe_key, fire_at, sent_at, error from notifications order by fire_at desc limit 20;
```
- `error = 'stale, skipped'`: it was more than 2 hours late (after downtime), so it was skipped on purpose.
- `error` mentions `403`: the VAPID keys changed since the phone subscribed. Press *Enable notifications* again on the phone.
- `error = 'no devices'`: no push subscription exists (see 6).

**6. Does the phone have a subscription?**
```sql
select id, left(endpoint, 40) as endpoint, created_at from push_subscriptions;
```
Empty → on the iPhone, open **Shipped from the Home Screen** → Settings → **Enable notifications**. Also check **iOS Settings → Notifications → Shipped** is allowed and Focus mode isn't hiding it.

**7. Send one by hand.** Settings → **Send test notification**. If that arrives but scheduled ones don't, the problem is in steps 2–5.

## Run the scheduler by hand

Safe to run any number of times: that's the point of ADR 0008. From the project folder:
```bash
curl -s -X POST "https://<your-production-domain>/api/tick" \
  -H "Authorization: Bearer $(grep '^TICK_SECRET=' .env.local | cut -d= -f2)"
```
You get `{"materialised":N,"sent":N,"failed":N,"ms":N}`. Run it twice: the second run should say `"sent":0` unless something new became due in between.

## Check cron is healthy (weekly habit)

```sql
-- failures in the last day
select count(*) filter (where status <> 'succeeded') as failed_runs, count(*) as runs
  from cron.job_run_details where start_time > now() - interval '1 day';
-- is the cron scheduler process alive?
select pid, state from pg_stat_activity where application_name ilike 'pg_cron scheduler';
```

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

**VAPID keys** (push): `npx web-push generate-vapid-keys` → update both keys in `.env.local` → `npm run vercel-env -- …` → redeploy → **every device must press Enable notifications again** (old subscriptions are tied to the old public key and will fail with 403/410; failed ones are cleaned up automatically).

**Resend API key:** Resend → API Keys → create new → `.env.local` → `npm run vercel-env -- …` → redeploy → delete the old key in Resend.

## Unpause Supabase (free tier, after 7 idle days)

1. Supabase dashboard → the project shows **Paused** → **Restore project**. It takes a few minutes.
2. The cron job resumes by itself. Check with the queries in *Notifications stopped* → steps 2–4.
3. Anything scheduled during the pause that's now more than 2 hours old is skipped on purpose (`stale, skipped`).

Why it happened: nothing called the database for 7 days, usually because the tick was failing *before* reaching Supabase (e.g. the Vercel project was deleted or the domain changed).

## Login emails

- **"Email address not authorized"**: Supabase's built-in sender only mails members of your Supabase organisation. Use that email, or set up custom SMTP below.
- **Rate limited (429)**: the built-in sender allows only a few emails per hour. Wait, or set up custom SMTP.
- **Custom SMTP with Resend:** Supabase → Authentication → Emails → **SMTP Settings** → enable. Host `smtp.resend.com`, port `465`, username `resend`, password = a Resend API key, sender = an address on your verified Resend domain.
- **The link opens Safari and doesn't log in the Home Screen app.** Expected (ADR 0004). Type the code in the app instead.
- **"That login link didn't work here".** The link was opened in a different browser from the one that asked for it. Use the code.

## Check the rules in SQL (the database layer of spec §2)

These run inside a transaction and end with `rollback`, so **nothing is saved**. Paste the whole block and run it. (The SQL Editor runs as the `postgres` superuser; `set local role` switches to what the app's users are.)

**Rule 1: the partial unique index refuses a second live item in a track.**
```sql
begin;
  insert into items (user_id, track, title) select id, 'cash', 'First live item' from auth.users limit 1;
  insert into items (user_id, track, title) select id, 'cash', 'Second live item' from auth.users limit 1;
  -- expected: ERROR 23505 duplicate key value violates unique constraint "one_live_item_per_track"
rollback;
```

**Rule 2: parking needs a reason and a date; retiring needs a lesson.**
```sql
begin;
  insert into items (user_id, track, title, status) select id, 'signal', 'Parked with no reason', 'parked' from auth.users limit 1;
  -- expected: ERROR 23514 ... violates check constraint "parked_needs_reason_and_date"
rollback;
```

**RLS: a request without a login gets nothing.**
```sql
begin;
  set local role anon;
  select count(*) from items;
  -- expected: ERROR 42501 permission denied for table items (anon has no access at all; ADR 0005)
rollback;
```

**RLS: a logged-in user sees only their own rows.**
```sql
begin;
  set local role authenticated;
  -- pretend to be a user who doesn't exist:
  select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated"}', true);
  select count(*) from items;          -- expected: 0, even though your items exist
  select count(*) from log_entries;    -- expected: 0
rollback;
```

**Rule 4: claiming twice claims nothing the second time.**
```sql
begin;
  insert into notifications (user_id, kind, dedupe_key, fire_at, title, body)
    select id, 'plan', 'runbook-test', now() - interval '1 minute', 'Test', 'Test' from auth.users limit 1;
  select count(*) as first_claim  from claim_due_notifications(50) where dedupe_key = 'runbook-test'; -- 1
  select count(*) as second_claim from claim_due_notifications(50) where dedupe_key = 'runbook-test'; -- 0
rollback;
```
Careful: the `claim_due_notifications` calls in this block also claim any *real* due notifications, and the `rollback` un-claims them. So run this when nothing is due (not at 09:00 sharp).

## Deploy and roll back

- Deploy: `npm run check && npx vercel@latest deploy --prod`
- Roll back to the previous version: Vercel → Project → **Deployments** → the last good one → **⋯ → Promote to Production** (or `npx vercel@latest rollback`).
- A database change is never rolled back by a Vercel rollback. Schema changes go in new migration files (`supabase/migrations/0002_…sql`), written so the previous app version still works with them.
