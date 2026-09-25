-- =============================================================================
-- 0002: record why a weekly partner email failed (ADR 0008, ADR 0014).
--
-- partner_emails already stops the Sunday email from going out twice: the
-- scheduler inserts the week's row first and only sends if that insert
-- succeeded. But if the send then fails for good (say, Resend refuses the
-- address), the row alone would claim the email went out. This column says
-- what happened instead, so Settings can show it.
--
-- A new migration, not an edit to 0001: 0001 is already applied, and applied
-- migrations are history.
-- =============================================================================

alter table public.partner_emails add column error text;

comment on column public.partner_emails.error is
  'Null = sent. Otherwise why the email for this week could not be sent (not retried).';
