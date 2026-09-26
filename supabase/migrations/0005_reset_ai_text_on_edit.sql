-- =============================================================================
-- Shipped v2, migration 0005: AI text follows the reminder it was written for.
--
-- The tick composes AI wording up to 10 minutes ahead (0004, ADR 0021). If the
-- owner then edits the plan (or Settings re-times the daily reminders), the
-- stored AI text would still describe the old time and action. Any change to an
-- unsent row's fire_at, title or body now clears the AI text, so the row is
-- composed again or goes out with its fresh template.
--
-- Doesn't fire for the compose step itself (it writes only ai_* columns) or for
-- the tick's post-claim body update (the row is already sent).
-- =============================================================================

create function public.notifications_reset_ai_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.sent_at is null
     and (new.fire_at is distinct from old.fire_at
          or new.title is distinct from old.title
          or new.body is distinct from old.body) then
    new.ai_title := null;
    new.ai_body := null;
    new.ai_status := null;
    new.ai_generated_at := null;
  end if;
  return new;
end;
$$;
revoke execute on function public.notifications_reset_ai_text() from public, anon, authenticated;

create trigger notifications_reset_ai_text before update of fire_at, title, body on public.notifications
  for each row execute function public.notifications_reset_ai_text();
