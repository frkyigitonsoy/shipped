-- =============================================================================
-- Database self-test: proves the rules and the security model, then undoes itself.
--
-- Paste into Supabase -> SQL Editor -> Run. It:
--   1. creates two throwaway users (the signup trigger gives them settings),
--   2. acts as user 1, as user 2, as a logged-out visitor, and as the scheduler,
--   3. tries every forbidden write and records what the database said,
--   4. ends by raising an error ON PURPOSE. An error inside a DO block undoes
--      everything the block did, so nothing (not even the test users) is kept.
--
-- You'll see a red "error" whose message is the report. Every line should read
-- "rejected …" or match its "(expect …)". Any "(BAD)" line means a rule is broken.
--
-- Covers: spec rule 1 (one live item per track), rule 2 (park/retire needs),
-- rule 4 (claim once), rule 6 (no deletes), rule 7 (RLS: own rows only), the
-- grants (anon gets nothing), and the additions in ADR 0014.
-- =============================================================================
do $$
declare
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  r text := E'\n';
  n int;
  i1 uuid; i_other uuid; nid uuid;
begin
  insert into auth.users (id, email, aud, role) values
    (u1, 'rollback-test-1@example.invalid', 'authenticated', 'authenticated'),
    (u2, 'rollback-test-2@example.invalid', 'authenticated', 'authenticated');
  select count(*) into n from public.settings where user_id in (u1, u2);
  r := r || format('01 signup trigger created settings rows: %s (expect 2)', n) || E'\n';

  -- Act as user 2 (this is what a logged-in request looks like to Postgres:
  -- the "authenticated" role plus the user's id in request.jwt.claims).
  perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.items (user_id, track, title) values (u2, 'signal', 'Other user item') returning id into i_other;

  -- Act as user 1.
  perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);

  insert into public.items (user_id, track, title) values (u1, 'cash', 'First live cash item') returning id into i1;
  r := r || '02 first live cash item: inserted' || E'\n';
  begin
    insert into public.items (user_id, track, title) values (u1, 'cash', 'Second live cash item');
    r := r || '03 second live in same track: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('03 second live in same track: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.items (user_id, track, title, status) values (u1, 'signal', 'Parked no reason', 'parked');
    r := r || '04 park without reason: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('04 park without reason: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.items (user_id, track, title, status, lesson) values (u1, 'signal', 'Retired blank', 'retired', E'\n\t ');
    r := r || '05 retire with blank lesson: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('05 retire with blank lesson: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.items (user_id, track, title, cycle_ends_on) values (u1, 'build', 'Bet without gates', current_date + 42);
    r := r || '06 build without gates: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('06 build without gates: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.items (user_id, track, title, gates) values (u1, 'build', 'Live bet no gate date', 'Continue if X');
    r := r || '07 live build without gate date: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('07 live build without gate date: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    delete from public.items where id = i1;
    r := r || '08 user deletes own item: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('08 user deletes own item: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  select count(*) into n from public.items where id = i_other;
  r := r || format('09 user 1 sees user 2''s item: %s rows (expect 0)', n) || E'\n';
  begin
    insert into public.items (user_id, track, title) values (u2, 'cash', 'Written for another user');
    r := r || '10 insert row owned by another user: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('10 insert row owned by another user: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.plans (user_id, item_id, trigger_at, action) values (u1, i_other, now() + interval '1 day', 'open the draft file now');
    r := r || '11 plan linked to another user''s item: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('11 plan linked to another user''s item: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.notifications (user_id, kind, dedupe_key, fire_at, title, body) values (u1, 'morning', 'morning:x', now(), 't', 'b');
    r := r || '12 user inserts a morning notification: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('12 user inserts a morning notification: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  insert into public.notifications (user_id, kind, dedupe_key, fire_at, title, body) values (u1, 'plan', 'plan:test', now() - interval '1 minute', 't', 'b') returning id into nid;
  r := r || '13 user inserts a plan reminder: inserted' || E'\n';
  update public.notifications set fire_at = now() - interval '2 minutes' where id = nid;
  get diagnostics n = row_count;
  r := r || format('14 user moves an unsent reminder: %s row updated (expect 1)', n) || E'\n';
  begin
    update public.notifications set sent_at = null where id = nid;
    r := r || '15 user writes sent_at: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('15 user writes sent_at: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.partner_emails (user_id, week_start) values (u1, current_date);
    r := r || '16 user writes partner_emails: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('16 user writes partner_emails: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    perform public.claim_due_notifications(50);
    r := r || '17 user calls claim function: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('17 user calls claim function: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (u1, 'https://evil.example/collect', 'k', 'a');
    r := r || '18 push endpoint on a random host: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('18 push endpoint on a random host: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;
  begin
    update public.settings set timezone = 'Europe/Istambul' where user_id = u1;
    r := r || '19 invalid time zone: ALLOWED (BAD)' || E'\n';
  exception when others then r := r || format('19 invalid time zone: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;

  -- A request with no login at all.
  reset role;
  set local role anon;
  begin
    select count(*) into n from public.items;
    r := r || format('20 anonymous select items: ALLOWED, %s rows (BAD)', n) || E'\n';
  exception when others then r := r || format('20 anonymous select items: rejected %s %s', sqlstate, left(sqlerrm, 70)) || E'\n';
  end;

  -- The scheduler's claim (run as the table owner, standing in for the service role).
  -- Note: this also claims any *real* due notifications; the rollback un-claims them.
  reset role;
  select count(*) into n from public.claim_due_notifications(50) where id = nid;
  r := r || format('21 first claim got the reminder: %s (expect 1)', n) || E'\n';
  select count(*) into n from public.claim_due_notifications(50) where id = nid;
  r := r || format('22 second claim got it again: %s (expect 0)', n) || E'\n';

  raise exception 'ROLLED BACK. RESULTS:%', r;
end $$;
