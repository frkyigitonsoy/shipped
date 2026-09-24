-- =============================================================================
-- Shipped — the whole database, in one file.
--
-- Read it top to bottom:
--   1. extensions      (add-on features of Postgres we rely on)
--   2. types           (the fixed vocabularies: tracks, statuses, feelings)
--   3. tables          (with CHECK constraints: rules the data itself must obey)
--   4. indexes         (speed, plus one index that is also a rule)
--   5. triggers        (automatic bookkeeping: updated_at, a settings row per user)
--   6. functions       (the scheduler's atomic "claim" step)
--   7. security        (row-level security on every table, and who may call what)
--
-- Design notes live in docs/adr/. The numbers in comments (ADR 0006 etc.) point there.
-- =============================================================================


-- 1. EXTENSIONS ---------------------------------------------------------------

-- Each extension is installed into a named schema. Without "with schema", it
-- would land in `public`, the schema the API exposes, and the security advisor
-- flags that.

-- pg_cron runs a job every minute inside the database (ADR 0007). Creates schema "cron".
create extension if not exists pg_cron with schema pg_catalog;
-- pg_net lets that job make an HTTP request (to /api/tick). Its functions live in schema "net".
create extension if not exists pg_net with schema extensions;
-- Vault stores the tick secret encrypted, so it never appears in SQL text (spec §15.9).
create extension if not exists supabase_vault with schema vault;
-- moddatetime keeps updated_at columns honest without app code remembering to.
create extension if not exists moddatetime with schema extensions;


-- 2. TYPES --------------------------------------------------------------------
-- Enums make the database reject a typo like 'buidl' instead of storing it forever.

create type public.track as enum ('cash', 'build', 'signal');
create type public.item_status as enum ('live', 'parked', 'retired', 'done');
create type public.feeling as enum ('overwhelm', 'fear', 'no_conviction', 'other');


-- 3. TABLES -------------------------------------------------------------------
-- Every table has user_id (spec rule 7: multi-user from the schema down), and no
-- table gives user_id a default: server code passes it from the logged-in session,
-- and row-level security (section 7) checks it matches.

-- One row per user: preferences. Times are *local* wall-clock times (ADR 0009);
-- lib/time.ts turns them into UTC instants when scheduling.
create table public.settings (
  user_id            uuid primary key references auth.users (id),
  -- An IANA zone name. Converting a timestamp with an unknown zone raises an
  -- error, so a typo like 'Europe/Istambul' is refused here instead of breaking
  -- the scheduler for this user every minute.
  timezone           text not null default 'Europe/Istanbul'
                     check (('2000-01-01 00:00'::timestamp at time zone timezone) is not null),
  morning_time       time not null default '09:00',
  evening_time       time not null default '21:00',
  review_dow         int  not null default 0 check (review_dow between 0 and 6), -- 0 = Sunday, like JavaScript getDay()
  review_time        time not null default '18:00',
  display_name       text,                 -- your name, for the partner email subject (ADR 0014)
  partner_name       text,
  partner_email      text,
  forgiveness_line   text not null default 'Lost time is lost. Blaming myself won''t get it back; the next 10 minutes might.',
  updated_at         timestamptz not null default now()
);

-- The things you work on. An item is never deleted (spec rule 6): it moves
-- between statuses, and the checks below say what each status requires.
create table public.items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id),
  track           public.track not null,
  title           text not null check (char_length(title) between 3 and 120),
  why             text,
  status          public.item_status not null default 'live',
  park_reason     text,
  review_on       date,
  lesson          text,
  gates           text,          -- build track: continue/kill criteria written on day 1
  cycle_ends_on   date,          -- build track: the day the 6-week bet reaches its gate
  gate_decision   text check (gate_decision in ('continue', 'kill')),
  gate_note       text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- Rule 2: parking without a reason and a review date is how ideas rot silently.
  -- (A CHECK passes when its expression is NULL, so each column is tested with
  -- "is not null" explicitly. "x ~ '\S'" means "contains at least one
  -- non-whitespace character", which refuses "", "   " and a lone newline alike.)
  constraint parked_needs_reason_and_date check (
    status <> 'parked' or (park_reason is not null and park_reason ~ '\S' and review_on is not null)
  ),
  -- Rule 2: retiring without writing down the lesson throws the lesson away.
  constraint retired_needs_lesson check (
    status <> 'retired' or (lesson is not null and lesson ~ '\S')
  ),
  -- 6-week bets: the kill criteria are written on day one, while you're calm.
  constraint build_needs_gates check (
    track <> 'build' or (gates is not null and gates ~ '\S')
  ),
  -- 6-week bets: a live bet always knows when its gate is.
  constraint live_build_needs_gate_date check (
    track <> 'build' or status <> 'live' or cycle_ends_on is not null
  ),
  -- Lets plans and log entries point at an item *and* prove it belongs to the
  -- same user (see the composite foreign keys below). ADR 0005.
  constraint items_id_user_unique unique (id, user_id)
);

-- Rule 1, database layer: at most one *live* item per (user, track).
-- A "partial" unique index only checks rows matching its WHERE clause, so any
-- number of parked/retired/done items may share a track. A second live one makes
-- Postgres raise error 23505 (unique_violation). ADR 0006 explains why this rule
-- is also checked in the server action and the UI.
create unique index one_live_item_per_track on public.items (user_id, track) where status = 'live';

-- If-then plans: "If <trigger>, then I <action>." Each becomes a notification.
create table public.plans (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id),
  item_id       uuid,
  trigger_at    timestamptz not null,  -- an instant, stored in UTC (ADR 0009)
  trigger_place text,
  action        text not null check (action ~ '\S'),
  done_at       timestamptz,
  created_at    timestamptz not null default now(),
  -- Composite foreign key: the item must exist AND belong to the same user.
  -- A plain "references items(id)" would let a row point at someone else's item,
  -- because foreign-key checks do not go through row-level security. ADR 0005.
  constraint plans_item_same_user foreign key (item_id, user_id) references public.items (id, user_id)
);

-- The shipped log. Its row count is the one number the app shows prominently.
create table public.log_entries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id),
  entry_date    date not null,         -- the user's local calendar date (ADR 0009)
  moved_forward text not null check (moved_forward ~ '\S'),
  learned       text,
  first_step    text,
  item_id       uuid,
  created_at    timestamptz not null default now(),
  constraint log_entries_item_same_user foreign key (item_id, user_id) references public.items (id, user_id)
);

-- Freeze protocol: each "I'm stuck" press.
create table public.stuck_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id),
  feeling     public.feeling not null,
  tiny_step   text not null check (tiny_step ~ '\S'),
  started_at  timestamptz not null default now(),
  finished    boolean
);

-- Weekly reviews, one per user per week.
create table public.reviews (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id),
  week_start         date not null,          -- Monday of the week reviewed
  last_priority_note text,
  evidence           text,
  woop               jsonb not null default '{}'::jsonb,  -- {cash:{wish,outcome,obstacle,plan_id}, ...}
  decisions          text,
  completed_at       timestamptz,
  -- One review per week: re-opening the wizard continues the same row.
  unique (user_id, week_start)
);

-- Where to deliver Web Push: one row per device/browser that said yes.
create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id),
  -- The push service URL; unique so re-subscribing updates, not duplicates.
  -- Only real push services are allowed: the scheduler POSTs to this URL, so an
  -- arbitrary value would let a user make our server call any address
  -- (server-side request forgery). Apple, Google, Mozilla, Microsoft.
  endpoint    text not null unique check (
    endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'
  ),
  p256dh      text not null,          -- the device's public key (payload encryption)
  auth        text not null,          -- the device's auth secret (payload encryption)
  created_at  timestamptz not null default now()
);

-- The outbox: every notification the app will ever send is first a row here.
-- sent_at doubles as the "claimed" flag (ADR 0008).
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id),
  kind        text not null check (kind in ('morning','evening','review','plan','stuck_timer','gate_due','park_review')),
  dedupe_key  text not null,                 -- e.g. 'morning:2026-09-26', 'plan:<id>'
  fire_at     timestamptz not null,
  title       text not null,
  body        text not null,
  url         text not null default '/',
  sent_at     timestamptz,
  error       text,
  -- Rule 4 (send at most once), part 1: the same logical notification can only
  -- exist once. The scheduler inserts "on conflict do nothing", so running it
  -- twice creates nothing new. Part 2 is claim_due_notifications() below.
  unique (user_id, dedupe_key)
);

-- Which weeks' partner emails have gone out. The primary key *is* the "once per
-- week" rule: the scheduler inserts this row first and only sends if the insert
-- succeeded (ADR 0008).
create table public.partner_emails (
  user_id     uuid not null references auth.users (id),
  week_start  date not null,
  sent_at     timestamptz not null default now(),
  primary key (user_id, week_start)
);


-- 4. INDEXES ------------------------------------------------------------------

-- The scheduler asks "what is due and unsent?" every minute. This partial index
-- contains only unsent rows, so it stays tiny no matter how much history piles up.
create index notifications_due_idx on public.notifications (fire_at) where sent_at is null;
-- The settings screen lists a user's latest notifications.
create index notifications_user_recent_idx on public.notifications (user_id, fire_at desc);

-- Foreign keys are not indexed automatically in Postgres. Row-level security
-- filters every query by user_id, so these make that filter cheap.
create index items_user_status_idx on public.items (user_id, status);
create index plans_user_trigger_idx on public.plans (user_id, trigger_at);
create index plans_item_idx on public.plans (item_id, user_id);
create index log_entries_user_date_idx on public.log_entries (user_id, entry_date desc);
create index log_entries_item_idx on public.log_entries (item_id, user_id);
create index stuck_events_user_idx on public.stuck_events (user_id, started_at desc);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);


-- 5. TRIGGERS -----------------------------------------------------------------

-- updated_at is set by the database on every UPDATE, so no code path can forget.
create trigger items_updated_at before update on public.items
  for each row execute function extensions.moddatetime(updated_at);
create trigger settings_updated_at before update on public.settings
  for each row execute function extensions.moddatetime(updated_at);

-- Every user gets a settings row the moment their account is created, so the
-- rest of the code can assume it exists. "security definer" lets this function
-- write to public.settings while running inside Supabase Auth's own insert;
-- the empty search_path stops it from resolving names in unexpected schemas.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

-- Functions in `public` can be called through the API by anyone unless we say
-- otherwise. This one is only meant to run as a trigger, so nobody may call it.
-- (Revoking EXECUTE doesn't stop the trigger from firing.)
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Seed settings for any users that already exist (spec §6).
insert into public.settings (user_id)
select id from auth.users
on conflict (user_id) do nothing;


-- 6. FUNCTIONS ----------------------------------------------------------------

-- Rule 4 (send at most once), part 2: the atomic claim (ADR 0008).
--
-- One statement both *finds* due notifications and *marks* them sent. Two
-- scheduler runs overlapping in time can't both grab the same row:
--   - FOR UPDATE locks the rows this run picked,
--   - SKIP LOCKED makes another run skip rows that are already locked instead of
--     waiting for them,
--   - and the UPDATE stamps sent_at before the transaction commits.
-- Only the rows returned here get sent, so a row is delivered by at most one run.
--
-- "as materialized" forces the locking sub-query to run exactly once, as
-- written. Without it, Postgres may inline the CTE into the UPDATE.
-- `volatile` because it changes data; `security invoker` because only the
-- service role calls it, and that role already bypasses RLS.
create function public.claim_due_notifications(p_limit int default 50)
returns setof public.notifications
language sql
volatile
security invoker
set search_path = ''
as $$
  with due as materialized (
    select q.id
      from public.notifications q
     where q.sent_at is null
       and q.fire_at <= now()
     order by q.fire_at
     limit p_limit
     for update skip locked
  )
  update public.notifications n
     set sent_at = now()
    from due
   where n.id = due.id
  returning n.*;
$$;

-- Only the scheduler (service role) may claim notifications.
revoke execute on function public.claim_due_notifications(int) from public, anon, authenticated;
grant execute on function public.claim_due_notifications(int) to service_role;


-- 7. SECURITY -----------------------------------------------------------------

-- Row-level security (RLS) on every table (spec rule 7, ADR 0005).
-- With RLS on and no policy, nobody but the service role sees anything. The
-- "own rows" policies below say: a logged-in user may read and write a row only
-- if its user_id is their own id. auth.uid() reads the id from the request's JWT
-- (the signed login token). Two scheduler tables get narrower policies further down.
-- "(select auth.uid())" instead of "auth.uid()" lets Postgres evaluate it once
-- per query rather than once per row.
alter table public.settings           enable row level security;
alter table public.items              enable row level security;
alter table public.plans              enable row level security;
alter table public.log_entries        enable row level security;
alter table public.stuck_events       enable row level security;
alter table public.reviews            enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notifications      enable row level security;
alter table public.partner_emails     enable row level security;

create policy "own rows" on public.settings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.items for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.plans for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.log_entries for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.stuck_events for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.reviews for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.push_subscriptions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Notifications are the scheduler's outbox, so users get narrower rights here.
-- If a user could reset sent_at or delete a sent row, they could make the same
-- notification go out again, breaking "at most once" (rule 4) at the database layer.
--   read:   your own rows (the settings screen shows recent ones);
--   insert: only the kinds the app creates on your behalf (plans, timers), unsent;
--   update: only rows not yet sent (editing a plan's time moves its reminder).
-- Everything else (materialising daily rows, claiming, marking sent) is the
-- scheduler's job, via the service role.
create policy "own rows: read" on public.notifications for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own rows: add plan and timer reminders" on public.notifications for insert to authenticated
  with check (
    (select auth.uid()) = user_id and kind in ('plan', 'stuck_timer') and sent_at is null and error is null
  );
create policy "own rows: edit unsent" on public.notifications for update to authenticated
  using ((select auth.uid()) = user_id and sent_at is null)
  with check ((select auth.uid()) = user_id and sent_at is null);

-- partner_emails is the "once per week" guard for the scheduler. Users may read
-- it; only the scheduler writes it.
create policy "own rows: read" on public.partner_emails for select to authenticated
  using ((select auth.uid()) = user_id);

-- Grants: which database *roles* may touch which tables at all. This check
-- happens BEFORE row-level security. Two layers (ADR 0005):
--   1. grants:  may this role use this table?   (anon: no. authenticated: yes.)
--   2. RLS:     which rows?                      (only your own)
-- Since mid-2026, new Supabase projects give API roles no table access by
-- default, so we write it down explicitly, which is clearer anyway.
--
-- The roles:
--   anon           a request with no login. Gets nothing: every data page needs login.
--   authenticated  a logged-in user (browser, server actions). RLS limits them to their rows.
--   service_role   the scheduler. Bypasses RLS, but still needs grants.
--
-- First remove everything, including the TRUNCATE/REFERENCES/TRIGGER rights
-- Supabase's defaults still hand out (TRUNCATE ignores RLS!). Any future
-- migration that creates a table must repeat this revoke.
revoke all on table
  public.settings, public.items, public.plans, public.log_entries, public.stuck_events,
  public.reviews, public.push_subscriptions, public.notifications, public.partner_emails
  from anon, authenticated, service_role;

-- Logged-in users: read and write their own data, but no DELETE (spec rule 6:
-- nothing is ever hard-deleted; items are parked, retired or done, and the
-- shipped count only goes up). The one exception: removing a device's push
-- subscription when it's dead or you switch notifications off.
grant select, insert, update on table
  public.settings, public.items, public.plans, public.log_entries,
  public.stuck_events, public.reviews, public.push_subscriptions
  to authenticated;
grant delete on table public.push_subscriptions to authenticated;
grant select, insert on table public.notifications to authenticated;
grant update (fire_at, title, body, url) on table public.notifications to authenticated;  -- column-level: never sent_at or error
grant select on table public.partner_emails to authenticated;

-- The scheduler: everything it needs to materialise, claim, mark and clean up.
grant select, insert, update, delete on table
  public.settings, public.items, public.plans, public.log_entries, public.stuck_events,
  public.reviews, public.push_subscriptions, public.notifications, public.partner_emails
  to service_role;

-- Supabase created this helper when the project was made. It's a security
-- definer function the API would let anyone call; nothing in Shipped needs to.
-- (Guarded, so the migration also runs on a database that doesn't have it.)
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;
