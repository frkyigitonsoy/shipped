-- =============================================================================
-- Shipped v2, migration 0004: AI-written notification text (SHIPPED_V2_SPEC_FINAL.md §3.6, §9).
--
-- Additive only. The scheduler (service role) writes the ai_* columns in a
-- "compose" step before sending; users can't: their column-level update grant
-- on notifications (0001) stays fire_at, title, body, url.
-- =============================================================================

alter table public.notifications add column ai_title        text;
alter table public.notifications add column ai_body         text;
alter table public.notifications add column ai_status       text check (ai_status in ('ok', 'fallback', 'skipped'));
alter table public.notifications add column ai_generated_at timestamptz;

alter table public.settings add column notification_language text not null default 'auto'
  check (notification_language in ('auto', 'en', 'tr'));
alter table public.settings add column ai_notifications boolean not null default true;

-- The compose step looks for unsent morning/plan/evening rows due in the next
-- 10 minutes that haven't been composed yet.
create index notifications_compose_idx on public.notifications (fire_at)
  where sent_at is null and ai_status is null and kind in ('morning', 'plan', 'evening');
