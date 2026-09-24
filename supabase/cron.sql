-- =============================================================================
-- supabase/cron.sql — switch on the scheduler (ADR 0007). Run by a human, once.
--
-- This is a TEMPLATE: it contains placeholders, never real values, so it is
-- safe to commit. Don't edit it by hand. Generate the real file instead:
--
--     npm run cron-sql -- https://<your-app>.vercel.app
--
-- That writes supabase/cron.local.sql (gitignored) with your real TICK_SECRET
-- and URL. Paste its contents into Supabase -> SQL Editor -> Run.
-- Re-running it is safe: the secret is updated in place and the job replaced.
--
-- What it sets up:
--   1. the tick secret, stored encrypted in Vault (spec §15.9: never in the job's SQL);
--   2. a pg_cron job that every minute POSTs to /api/tick with that secret;
--   3. a nightly job that trims cron's history table so it doesn't grow forever.
-- =============================================================================

-- 1. Store (or rotate) the secret in Vault. The job below reads it at run time.
do $$
begin
  if exists (select 1 from vault.secrets where name = 'tick_secret') then
    perform vault.update_secret((select id from vault.secrets where name = 'tick_secret'), '<TICK_SECRET>');
  else
    perform vault.create_secret('<TICK_SECRET>', 'tick_secret', 'Bearer token that pg_cron sends to /api/tick');
  end if;
end;
$$;

-- 2. Every minute ('* * * * *'), ask the app to do its scheduler work.
-- Point this at the PRODUCTION domain (https://<project>.vercel.app), not the
-- per-deployment URL that `vercel deploy` prints: those are password-protected.
-- cron.schedule() with an existing name replaces that job, so no duplicates.
select cron.schedule('shipped-tick', '* * * * *', $$
  select net.http_post(
    url := '<NEXT_PUBLIC_APP_URL>/api/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tick_secret')
    ),
    body := '{}'::jsonb,
    -- The default (5 s) can be shorter than a cold start plus sending pushes.
    timeout_milliseconds := 30000
  );
$$);

-- 3. Keep 7 days of run history (an every-minute job writes ~1,440 rows a day).
select cron.schedule('shipped-purge-cron-history', '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

-- Check: you should see both jobs, active.
select jobid, jobname, schedule, active from cron.job order by jobid;
