-- =============================================================================
-- Shipped v2, migration 0003: tracks become data, steps, blocks and the ramp,
-- AI tables, stuck-coach columns (SHIPPED_V2_SPEC_FINAL.md §3.1–3.5).
--
-- It migrates existing rows: every user gets the four default tracks, every
-- item is re-pointed from the old `track` enum to its track row, and weekly
-- reviews' WOOP answers are re-keyed from "cash"/"build"/"signal" to track ids.
--
-- Differences from the spec's SQL, and why (ADR 0015):
--   - foreign keys that point at a user's own rows are composite (id, user_id),
--     as in 0001: foreign-key checks bypass RLS, so a plain `references x(id)`
--     would let a row point at another user's track/item/step;
--   - named constraints and triggers, so errors map to friendly sentences;
--   - ai_drafts.dismissed_at, so "Dismiss" is remembered without a delete.
-- =============================================================================


-- 1. TRACKS -------------------------------------------------------------------

create table public.tracks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id),
  name           text not null,
  description    text,
  position       int  not null default 0,
  status         text not null default 'active' check (status in ('active', 'archived')),
  runs_bets      boolean not null default false,   -- 6-week bets with gates (was: Build only)
  archive_reason text,
  archived_at    timestamptz,
  created_at     timestamptz not null default now(),
  constraint tracks_name_check check (char_length(name) between 2 and 40 and name ~ '\S'),
  constraint archived_needs_reason check (status <> 'archived' or (archive_reason is not null and archive_reason ~ '\S')),
  constraint tracks_id_user_unique unique (id, user_id)
);
-- Two active tracks can't share a name (case-insensitive). Archived ones may.
create unique index tracks_unique_active_name on public.tracks (user_id, lower(name)) where status = 'active';
create index tracks_user_idx on public.tracks (user_id, position);

alter table public.settings add column max_active_tracks int not null default 4 check (max_active_tracks between 1 and 6);

-- Seed the four default tracks for every existing user.
insert into public.tracks (user_id, name, description, position, runs_bets)
select u.id, t.name, t.description, t.position, t.runs_bets
  from auth.users u
 cross join (values
   ('Cash',            'Paid work from skills you already have', 0, false),
   ('Build',           'One product bet, six weeks at a time',   1, true),
   ('Signal',          'One public output per week',             2, false),
   ('Family business', 'Work for the family business',           3, false)
 ) as t (name, description, position, runs_bets);

-- New users get the same four tracks at signup (signups are off, but the
-- schema stays multi-user ready).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.tracks (user_id, name, description, position, runs_bets)
  select new.id, t.name, t.description, t.position, t.runs_bets
    from (values
      ('Cash',            'Paid work from skills you already have', 0, false),
      ('Build',           'One product bet, six weeks at a time',   1, true),
      ('Signal',          'One public output per week',             2, false),
      ('Family business', 'Work for the family business',           3, false)
    ) as t (name, description, position, runs_bets)
   where not exists (select 1 from public.tracks x where x.user_id = new.id);
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;


-- 2. ITEMS: from the track enum to track_id ------------------------------------

alter table public.items add column track_id uuid;

-- Backfill by name ('cash' -> Cash …). updated_at is left alone: the partner
-- email reads it to find this week's gate decisions.
alter table public.items disable trigger items_updated_at;
update public.items i
   set track_id = t.id
  from public.tracks t
 where t.user_id = i.user_id
   and t.status = 'active'
   and lower(t.name) = i.track::text;
alter table public.items enable trigger items_updated_at;

do $$
begin
  if exists (select 1 from public.items where track_id is null) then
    raise exception 'items without a track after the backfill; nothing was changed';
  end if;
end;
$$;

alter table public.items alter column track_id set not null;
alter table public.items
  add constraint items_track_same_user foreign key (track_id, user_id) references public.tracks (id, user_id);

-- The v1 rules that named the enum go; the trigger below replaces them.
alter table public.items drop constraint build_needs_gates;
alter table public.items drop constraint live_build_needs_gate_date;
drop index public.one_live_item_per_track;
alter table public.items drop column track;
drop type public.track;

-- Rule 1, database layer, now per track row.
create unique index one_live_item_per_track on public.items (user_id, track_id) where status = 'live';
create index items_track_idx on public.items (track_id, user_id);

-- Rules that depend on the item's track:
--   - a live item in a bets track carries its gates and gate date;
--   - nothing goes live in an archived track.
create function public.items_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
begin
  if new.status = 'live' then
    -- FOR SHARE waits for a concurrent change to the same track (archiving it,
    -- turning bets on) to commit, so both triggers see each other's result.
    select status, runs_bets into t from public.tracks
     where id = new.track_id and user_id = new.user_id
       for share;
    if found and t.status = 'archived' then
      raise exception using errcode = '23514', message = 'live_item_needs_active_track';
    end if;
    if found and t.runs_bets and (new.gates is null or new.gates !~ '\S' or new.cycle_ends_on is null) then
      raise exception using errcode = '23514', message = 'live_bet_needs_gates_and_date';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.items_guard() from public, anon, authenticated;
create trigger items_guard before insert or update of status, track_id, gates, cycle_ends_on on public.items
  for each row execute function public.items_guard();

-- Rules on tracks:
--   - the active-track cap (settings.max_active_tracks), on create and restore;
--   - archiving needs the live item moved out first (the app parks it);
--   - turning bets on needs the live item to carry gates and a gate date.
create function public.tracks_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cap int;
  active_count int;
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active') then
    -- Locking the settings row serialises two tracks being added at once.
    select max_active_tracks into cap from public.settings where user_id = new.user_id for update;
    select count(*) into active_count
      from public.tracks
     where user_id = new.user_id and status = 'active' and id <> new.id;
    if active_count >= coalesce(cap, 4) then
      raise exception using errcode = '23514', message = 'active_track_cap',
        detail = format('At most %s active tracks.', coalesce(cap, 4));
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if new.status = 'archived' and old.status <> 'archived' then
      if exists (select 1 from public.items where track_id = new.id and status = 'live') then
        raise exception using errcode = '23514', message = 'archive_needs_no_live_item';
      end if;
      new.archived_at := coalesce(new.archived_at, now());
    end if;
    if new.status = 'active' and old.status = 'archived' then
      new.archive_reason := null;
      new.archived_at := null;
    end if;
    if new.runs_bets and not old.runs_bets and exists (
      select 1 from public.items
       where track_id = new.id and status = 'live'
         and (gates is null or gates !~ '\S' or cycle_ends_on is null)
    ) then
      raise exception using errcode = '23514', message = 'live_bet_needs_gates_and_date';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.tracks_guard() from public, anon, authenticated;
create trigger tracks_guard before insert or update on public.tracks
  for each row execute function public.tracks_guard();


-- 3. REVIEWS: re-key WOOP answers from the enum names to track ids ---------------

update public.reviews r
   set woop = (
     select coalesce(jsonb_object_agg(coalesce(t.id::text, e.key), e.value), '{}'::jsonb)
       from jsonb_each(r.woop) e
       left join public.tracks t
         on t.user_id = r.user_id and t.status = 'active' and lower(t.name) = e.key
   )
 where r.woop <> '{}'::jsonb;

alter table public.reviews add column ramp_decision text check (ramp_decision in ('level_up', 'stay'));


-- 4. STEPS ----------------------------------------------------------------------

create table public.steps (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id),
  item_id    uuid not null,
  position   int  not null,
  text       text not null,
  done_at    timestamptz,
  source     text not null default 'manual' check (source in ('manual', 'ai')),
  created_at timestamptz not null default now(),
  constraint steps_text_check check (char_length(text) between 3 and 160 and text ~ '\S'),
  constraint steps_item_same_user foreign key (item_id, user_id) references public.items (id, user_id),
  constraint steps_id_user_unique unique (id, user_id)
);
create index steps_item_idx on public.steps (item_id, user_id, position);
create index steps_user_idx on public.steps (user_id);

alter table public.plans add column step_id uuid;
alter table public.plans
  add constraint plans_step_same_user foreign key (step_id, user_id) references public.steps (id, user_id);
create index plans_step_idx on public.plans (step_id, user_id);


-- 5. BLOCKS AND THE RAMP ---------------------------------------------------------

create table public.blocks (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id),
  track_id        uuid,
  item_id         uuid,
  planned_minutes int  not null default 50 check (planned_minutes between 1 and 120),
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  completed       boolean not null default false,
  constraint blocks_track_same_user foreign key (track_id, user_id) references public.tracks (id, user_id),
  constraint blocks_item_same_user foreign key (item_id, user_id) references public.items (id, user_id)
);
create index blocks_user_started_idx on public.blocks (user_id, started_at desc);
create index blocks_track_idx on public.blocks (track_id, user_id);
create index blocks_item_idx on public.blocks (item_id, user_id);

alter table public.settings add column ramp_start_date date not null default current_date;
alter table public.settings add column ramp_level int not null default 1 check (ramp_level between 1 and 4);

-- "Block done. Log what moved?" is a new notification kind, created by the
-- user's own action like plan and timer reminders.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (
  kind in ('morning', 'evening', 'review', 'plan', 'stuck_timer', 'gate_due', 'park_review', 'block_timer')
);
drop policy "own rows: add plan and timer reminders" on public.notifications;
create policy "own rows: add plan and timer reminders" on public.notifications for insert to authenticated
  with check (
    (select auth.uid()) = user_id and kind in ('plan', 'stuck_timer', 'block_timer') and sent_at is null and error is null
  );


-- 6. AI TABLES ------------------------------------------------------------------

create table public.ai_calls (
  id            bigserial primary key,
  user_id       uuid not null references auth.users (id),
  feature       text not null check (feature in
                  ('capture_parse', 'stt', 'stuck', 'breakdown', 'proceed', 'plan_check', 'review', 'notify')),
  model         text not null,
  input_tokens  int,
  output_tokens int,
  audio_seconds int,
  usd           numeric(10, 5) not null default 0,
  latency_ms    int,
  ok            boolean not null,
  error         text,
  created_at    timestamptz not null default now(),
  -- Costs and counts are never negative: the daily budget sums usd.
  constraint ai_calls_nonnegative check (
    usd >= 0 and coalesce(input_tokens, 0) >= 0 and coalesce(output_tokens, 0) >= 0
    and coalesce(audio_seconds, 0) >= 0 and coalesce(latency_ms, 0) >= 0
  )
);
create index ai_calls_user_recent_idx on public.ai_calls (user_id, created_at desc);

create table public.captures (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id),
  source           text not null check (source in ('voice', 'text')),
  mode             text not null default 'general' check (mode in ('general', 'evening')),
  transcript       text not null,
  duration_seconds int,
  created_at       timestamptz not null default now(),
  constraint captures_id_user_unique unique (id, user_id)
);
create index captures_user_recent_idx on public.captures (user_id, created_at desc);

create table public.proposals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id),
  capture_id  uuid not null,
  kind        text not null check (kind in
                ('log_entry', 'create_item', 'add_step', 'complete_step', 'create_plan',
                 'complete_plan', 'park_item', 'suggest_track')),
  payload     jsonb not null,
  quote       text not null,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'edited', 'rejected', 'expired')),
  result_id   uuid,
  resolved_at timestamptz,
  created_at  timestamptz not null default now(),
  constraint proposals_capture_same_user foreign key (capture_id, user_id)
    references public.captures (id, user_id) on delete cascade
);
create index proposals_capture_idx on public.proposals (capture_id, user_id);
create index proposals_user_status_idx on public.proposals (user_id, status, created_at);

create table public.ai_drafts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id),
  kind         text not null check (kind in ('proceed', 'review')),
  ref_id       uuid,
  content      jsonb not null,
  created_at   timestamptz not null default now(),
  dismissed_at timestamptz
);
create index ai_drafts_user_ref_idx on public.ai_drafts (user_id, kind, ref_id, created_at desc);


-- 7. STUCK COACH ----------------------------------------------------------------

alter table public.stuck_events add column item_id uuid;
alter table public.stuck_events
  add constraint stuck_events_item_same_user foreign key (item_id, user_id) references public.items (id, user_id);
alter table public.stuck_events add column ai_message text;
alter table public.stuck_events add column ai_options jsonb;
alter table public.stuck_events add column chosen_option int;
create index stuck_events_item_idx on public.stuck_events (item_id, user_id);


-- 8. SECURITY -------------------------------------------------------------------
-- As in 0001: RLS "own rows" on every new table, explicit grants, no DELETE for
-- users (nothing is hard-deleted), and the service role only for the scheduler.

alter table public.tracks    enable row level security;
alter table public.steps     enable row level security;
alter table public.blocks    enable row level security;
alter table public.ai_calls  enable row level security;
alter table public.captures  enable row level security;
alter table public.proposals enable row level security;
alter table public.ai_drafts enable row level security;

create policy "own rows" on public.tracks for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.steps for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.blocks for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.ai_calls for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.captures for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.proposals for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.ai_drafts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on table
  public.tracks, public.steps, public.blocks, public.ai_calls, public.captures, public.proposals, public.ai_drafts
  from anon, authenticated, service_role;
revoke all on sequence public.ai_calls_id_seq from anon, authenticated, service_role;

grant select, insert, update on table
  public.tracks, public.steps, public.blocks, public.proposals, public.ai_drafts
  to authenticated;
-- The AI log and captures are append-only for users.
grant select, insert on table public.captures to authenticated;
-- Column-level: users can't choose the id or the timestamp of a log row.
grant select on table public.ai_calls to authenticated;
grant insert (user_id, feature, model, input_tokens, output_tokens, audio_seconds, usd, latency_ms, ok, error)
  on table public.ai_calls to authenticated;
grant usage on sequence public.ai_calls_id_seq to authenticated;

grant select, insert, update, delete on table
  public.tracks, public.steps, public.blocks, public.ai_calls, public.captures, public.proposals, public.ai_drafts
  to service_role;
grant usage on sequence public.ai_calls_id_seq to service_role;
