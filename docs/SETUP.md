# Setup: from zero to Shipped on your iPhone

This guide is written for someone who has never deployed a web app. Follow it top to bottom. Every step says **where to click** and **how to know it worked**. Supabase and Vercel rename menu items now and then; if a label doesn't match exactly, look for the closest one.

> **Status for Yiğit's install (25 Sep 2026):** done: 0–2.5, 3.1 (a Resend key is in `.env.local`), 4 (keys copied to Vercel and redeployed), 5, 6, 7 (the scheduler answers 200 every minute), 2.6 (Resend SMTP and the code templates; code login works) and 8 (on the Home Screen, notifications on). The production domain is **https://shipped-gamma.vercel.app** (Vercel project `studio-79cd/shipped`). Emails send from `updates.yigitonsoy.com` (verified in Resend; `EMAIL_FROM` updated in `.env.local` and Vercel). Still to do: the Supabase SMTP sender (2.6 b.) on the same domain, and the device checks (a plan push, the stuck timer, the partner email preview). After changing keys in `.env.local`, re-run step 4.4 (`npm run vercel-env -- https://shipped-gamma.vercel.app`) and 4.5 (redeploy).

**You will need:** a Mac with a terminal, an email address, about 45 minutes, and your iPhone (iOS 16.4 or newer).

**Secrets rule:** secrets go into `.env.local`, Vercel and Supabase. Never into chats, screenshots, commits or email.

---

## 0. Install Node.js (once per Mac)

Node.js runs JavaScript outside a browser, and every command below needs it.

1. In Terminal, run `node -v`. If it prints `v24.x.x`, skip to "Then install the project's packages" below.
2. Otherwise download the **LTS** macOS installer from <https://nodejs.org> and run it. Or, if your Mac has Homebrew, run `brew install node@24` and then `brew link --force node@24` (Homebrew doesn't put versioned formulas like `node@24` on your PATH until you link them). On older Intel Macs where Homebrew has no prebuilt Node, use the nodejs.org installer.
3. Open a new Terminal window and run `node -v` again. You should see `v24…`.

Then install the project's packages, from the project folder:

```bash
cd "<path to>/shipped"
npm install
```

## 1. Generate your own secrets (on your Mac)

1. Copy the template: `cp .env.example .env.local`
2. **Tick secret.** This is the password `pg_cron` uses to call `/api/tick`. Run:
   ```bash
   openssl rand -hex 32
   ```
   Paste the 64 characters after `TICK_SECRET=` in `.env.local`.
3. **Push keys (VAPID).** Run:
   ```bash
   npx web-push generate-vapid-keys
   ```
   Paste the *Public Key* after `NEXT_PUBLIC_VAPID_PUBLIC_KEY=` and the *Private Key* after `VAPID_PRIVATE_KEY=`. Set `VAPID_SUBJECT=mailto:<your email>`.

✅ **Check:** `.env.local` has values for `TICK_SECRET`, both VAPID keys and `VAPID_SUBJECT`.

## 2. Supabase: database and login

### 2.1 Create the project
1. Go to <https://supabase.com/dashboard> and sign in (any email works; 2.6 explains which address your Shipped login must use).
2. **New project.** Name: `shipped`. Region: **Central EU (Frankfurt)**, which is close to Istanbul and to the Vercel region we use. Generate a database password and save it in your password manager (you won't need it day to day).
3. Wait until the project says it's ready (about 2 minutes).

### 2.2 Copy the public values
Go to **Project Settings → Data API** (or **API**):
- Copy the **Project URL** → `.env.local` → `NEXT_PUBLIC_SUPABASE_URL=`

Go to **Project Settings → API Keys**:
- Copy the **Publishable key** (`sb_publishable_…`) → `NEXT_PUBLIC_SUPABASE_ANON_KEY=`

### 2.3 Run the migrations (creates all tables and turns on pg_cron and pg_net)
1. Open **SQL Editor → New query**.
2. Open `supabase/migrations/0001_init.sql` from this repo, copy **all** of it, paste, press **Run**.
3. New query again: do the same with `supabase/migrations/0002_partner_email_error.sql`. Migrations always run **in number order**, each exactly once.
4. ✅ **Check:** **Table Editor** lists nine tables (`items`, `log_entries`, `notifications`, …), each with a shield or "RLS enabled" badge.
5. ✅ **Check the rules:** run `supabase/tests/selftest.sql` the same way. The result is a red "error" whose message lists 32 checks (01–31 and 01b), all `rejected …` or matching their `(expect …)`. The error is on purpose: it undoes the test (RUNBOOK → "Check the rules in SQL").

*(The migration itself enables the `pg_cron`, `pg_net`, `supabase_vault` (Vault) and `moddatetime` extensions, so there's nothing to switch on by hand. If it errors with "permission denied to create extension", enable `pg_cron` and `pg_net` under **Database → Extensions** and run the file again.)*

### 2.4 The secret key → `.env.local`  ← *start here for Yiğit's install*
**Project Settings → API Keys → Secret keys.** If the list is empty, press **Create secret key** (name it `shipped-scheduler`). Copy it (`sb_secret_…`) into `.env.local` after `SUPABASE_SERVICE_ROLE_KEY=`.

This key bypasses all security rules. It only ever goes into `.env.local` and Vercel.

### 2.5 Tell Supabase where the app lives (after you know your Vercel URL: step 4)
**Authentication → URL Configuration:**
- **Site URL:** `https://<your-app>.vercel.app`
- **Redirect URLs → Add URL:** `https://<your-app>.vercel.app/**` and `http://localhost:3000/**`

Why: after you tap a login link, Supabase only sends you to addresses on this list.

### 2.6 Send login emails through Resend, with a code in them
iPhone Home Screen apps can't receive a tapped login link (iOS opens links in Safari, which has separate cookies). The fix is a code you type (ADR 0004). The code has to be added to Supabase's email templates. **Free-plan projects created since June 2026 can only edit templates once Supabase sends email through your own mail server** ("custom SMTP"); until then the Templates page says "Set up custom SMTP to edit templates". Shipped uses Resend's mail server, which it needs anyway for the partner email.

**a. Resend account and a key for Supabase**
1. Sign up at <https://resend.com> **with the email you'll log in to Shipped with** (Google sign-in is fine). Why: until you verify a domain (step 3), Resend's test sender `onboarding@resend.dev` only delivers to your Resend account's own address.
2. **API Keys → Create API key.** Name: `supabase-smtp`. Permission: **Sending access** (if Supabase later reports an SMTP login error, make a **Full access** key instead). Copy it (`re_…`). This one goes into Supabase in b., not into `.env.local`. Step 3 makes a second key for the app, so either can be replaced without breaking the other.

**b. Custom SMTP in Supabase**
**Authentication → Emails → SMTP Settings** tab (or press **Set up SMTP** on the Templates warning) → turn on **Enable custom SMTP** and fill in:

| Field | Value |
|---|---|
| Sender email address | `onboarding@resend.dev` (later: an address on your verified domain, step 3) |
| Sender name | `Shipped` |
| Host | `smtp.resend.com` |
| Port number | `465` |
| Minimum interval per user | leave the default |
| Username | `resend` |
| Password | the `supabase-smtp` key from a. |

Press **Save**. Supabase now allows 30 emails an hour (**Authentication → Rate Limits**), plenty for one person.

**c. The templates**
**Authentication → Emails → Templates** (the message about custom SMTP is gone now). Edit **both**:

- **Magic Link**: used for every login after the first.
- **Confirm signup**: used the very first time an email logs in.

For each: set **Subject** to `Your Shipped login code` and replace the body with:

```html
<h2>Log in to Shipped</h2>
<p>Your code:</p>
<p style="font-size:28px;letter-spacing:6px;font-weight:600">{{ .Token }}</p>
<p>Type it into the app. On a computer you can instead
  <a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email">log in with this link</a>.</p>
<p>If you didn't ask for this, you can ignore this email.</p>
```

Press **Save** on each.

✅ **Check** (at step 5): the email comes from "Shipped" and shows a 6-digit code. If nothing arrives, **Resend → Emails** lists every send and why it failed (RUNBOOK → "Login emails").

*Test sender caveat:* Resend's docs don't say whether `onboarding@resend.dev` works over SMTP (its Supabase guide assumes a verified domain). If the send shows as failed with a 403 about testing emails, the fix is a sender on a verified domain (step 3).

> **Email limits.** With custom SMTP, Supabase's own restrictions (built-in sender only delivering to members of your Supabase organisation, a few emails an hour) no longer apply. The one that remains is Resend's test sender: login emails only reach your Resend account's address. Verifying a domain (step 3) lifts it; then change **Sender email** here too.

## 3. Resend: the weekly partner email

You made the Resend account in 2.6.

1. **API Keys → Create API key.** Name: `shipped-app`. Permission: **Sending access**. Copy it (`re_…`) → `.env.local` → `RESEND_API_KEY=`.
2. **Sender address:**
   - *Testing:* keep `EMAIL_FROM=Shipped <onboarding@resend.dev>`. **Limitation:** this test sender only delivers to *your own* Resend account email, so your partner won't receive anything yet.
   - *For real:* **Domains → Add Domain**, enter a domain you own (e.g. `yourname.com`), and add the DNS records it shows at your domain registrar. When Resend shows **Verified**, set `EMAIL_FROM=Shipped <shipped@yourname.com>`, and change **Sender email** in Supabase's SMTP Settings (2.6 b.) to the same domain.

## 3b. AI keys (v2: capture, coaching, review copilot, notification wording)

1. **Anthropic:** <https://console.anthropic.com> → API Keys → Create Key (a personal key, one workspace). Add credit under Billing. → `.env.local` → `ANTHROPIC_API_KEY=`.
2. **OpenAI** (speech-to-text only): <https://platform.openai.com> → API keys → Create new secret key, with a few dollars of credit. → `OPENAI_API_KEY=`.
3. `MAX_AI_USD_PER_DAY=1.00` is the daily ceiling for all AI and speech-to-text spend. Without the keys everything still works the manual way ("AI is off (no key)").
4. Copy them to Vercel with step 4.4 and redeploy. The model IDs in use are in docs/VERIFY.md.

## 4. Deploy to Vercel

We deploy from this folder with the Vercel command-line tool (ADR 0013). Vercel is where the app runs.

1. **Log in once** (it opens your browser; approve it):
   ```bash
   npx vercel@latest login
   ```
2. **Create and link the project:**
   ```bash
   npx vercel@latest link --yes --project shipped
   ```
3. **First deploy** (this builds the app and gives it its permanent address):
   ```bash
   npx vercel@latest deploy --prod
   ```
   Then find your **production domain**: Vercel dashboard → project **shipped** → **Domains** (it looks like `https://shipped-xxxx.vercel.app`). ⚠️ The long URL that `deploy` prints is that one deployment's private address. Always use the production domain.
4. **Copy your settings to Vercel** (reads `.env.local` and prints only variable *names*, never values):
   ```bash
   npm run vercel-env -- https://<your-production-domain>
   ```
5. **Deploy again** so the app picks up the settings:
   ```bash
   npx vercel@latest deploy --prod
   ```
6. Now do step **2.5** with your production domain.

✅ **Check:** opening `https://<your-production-domain>` in a private window redirects to `/login`. And:
```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<your-production-domain>/manifest.webmanifest
```
prints `200` (the site is public; a `401` means Deployment Protection is on for production: Vercel → Project → Settings → Deployment Protection → set to "Standard").

## 5. Log in once

1. Open your production URL in Safari or Chrome on your computer.
2. Enter your email → **Send me a login code**.
3. Type the code from the email (or click the link in it).
4. ✅ **Check:** you land on **Today** and see "You're logged in" (M0) or your three tracks (M1+).

## 6. Close the door behind you

**Supabase → Authentication → Sign In / Providers → turn off "Allow new users to sign up" → Save.**

Why: Shipped has exactly one user. With signups off, the login form only works for your existing account; a stranger's email gets "no account here".

## 7. Switch on the scheduler

1. On your Mac, generate the SQL with your real secret and URL:
   ```bash
   npm run cron-sql -- https://<your-production-domain>
   ```
   This writes `supabase/cron.local.sql` (never committed).
2. Open that file, copy everything, and paste it into **Supabase → SQL Editor → New query → Run**.
3. ✅ **Check:** the result shows two rows, `shipped-tick` (`* * * * *`) and `shipped-purge-cron-history`, both `active = true`. Also run:
   ```sql
   select * from cron.job;
   ```
4. After two minutes, check that the calls succeed:
   ```sql
   select status_code, left(content, 120) as body, created
     from net._http_response order by created desc limit 5;
   ```
   You want `200` and a body like `{"materialised":2,"sent":0,"failed":0,...}`. A `401` means the secret in Vault differs from Vercel's `TICK_SECRET` (repeat step 4.4, then 4.5 (the redeploy), then this step).
5. Delete `supabase/cron.local.sql`.

## 8. Put it on your iPhone

1. On the iPhone, open your production URL in **Safari**.
2. Tap **Share** (the square with the arrow; on iOS 26+ it may be behind **•••**) → **Add to Home Screen** → keep **Open as Web App** on → **Add**.
3. Open **Shipped from the Home Screen** (not from Safari) and log in there **with the code**. The Home Screen app has its own login, separate from Safari.
4. Go to **Settings → Enable notifications** → **Allow**.
5. Tap **Send test**. ✅ It should arrive within a few seconds (the page also shows "Sent to 1 of 1 device(s)").

Then fill in your times, your partner's name and email, and your forgiveness line in **Settings**.

---

## Where things live afterwards

| What | Where |
|---|---|
| Code | this folder (commit with git) |
| Secrets | `.env.local` (your Mac), Vercel → Project → Settings → Environment Variables, Supabase Vault (`tick_secret`) |
| Database | Supabase → Table Editor / SQL Editor |
| Scheduler | Supabase → Integrations → Cron (or `select * from cron.job`) |
| Logs | Vercel → Project → Logs (one JSON line per tick) |
| When something breaks | `docs/RUNBOOK.md` |
