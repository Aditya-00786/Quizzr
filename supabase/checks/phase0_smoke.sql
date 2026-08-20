-- ============================================================================
-- Phase 0 smoke test — run in the Supabase SQL editor (or any psql session as
-- the postgres role) AFTER `supabase db push`.
--
-- It creates a throwaway course, asserts that every Phase 0 constraint fires
-- when it should, and ROLLS BACK. Nothing survives.
--
-- Success looks like a wall of NOTICE lines ending in "ALL PHASE 0 CHECKS
-- PASSED". Any failure raises and aborts, naming the check that broke.
--
-- What this canNOT check: acceptance tests 1–12 need a student JWT going
-- through the API. The postgres role bypasses RLS by design, so running those
-- here would report a false pass. They land with auth in Phase 1.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Capability matrix (§3.1)
-- ---------------------------------------------------------------------------
do $$
begin
  assert (select count(*) from public.role_capabilities where role = 'owner') = 12,
    'owner should hold all 12 capabilities';

  -- The TA restrictions that acceptance test 22 depends on.
  assert not exists (
    select 1 from public.role_capabilities
     where role = 'ta'
       and capability in ('manage_members', 'manage_course', 'manage_roster',
                          'approve_access', 'publish_standings', 'export_csv',
                          'delete_entities')
  ), 'TA must hold no roster, settings, approval, export, publish or delete capability';

  -- Test 23: co-instructor cannot manage members or delete.
  assert not exists (
    select 1 from public.role_capabilities
     where role = 'co_instructor'
       and capability in ('manage_members', 'delete_entities')
  ), 'co_instructor must not manage members or delete';

  -- §3.1: TAs DO get bank publishing — authoring without it is hollow.
  assert exists (
    select 1 from public.role_capabilities where role = 'ta' and capability = 'publish_bank'
  ), 'TA should be able to publish a bank';

  raise notice 'PASS 1/8 — capability matrix';
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. UUIDv7 generator (§2.4)
-- ---------------------------------------------------------------------------
do $$
declare a uuid; b uuid;
begin
  a := public.uuid_generate_v7();
  perform pg_sleep(0.01);
  b := public.uuid_generate_v7();
  assert substring(a::text, 15, 1) = '7', 'uuid_generate_v7 must set version 7';
  assert a < b, 'UUIDv7 values must sort by creation time';
  raise notice 'PASS 2/8 — uuid_generate_v7';
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. §3.2 — the TA integrity constraint, from BOTH directions (tests 16, 24)
-- ---------------------------------------------------------------------------
do $$
declare
  v_course uuid;
  v_section uuid;
begin
  insert into public.courses (course_code, course_name)
  values ('SMOKE101', 'Phase 0 smoke test') returning id into v_course;

  insert into public.sections (course_id, name)
  values (v_course, 'Section A') returning id into v_section;

  -- Direction 1: staff member first, then a roster row for the same email.
  insert into public.course_members (course_id, email, role)
  values (v_course, 'ta.person@goa.bits-pilani.ac.in', 'ta');

  begin
    insert into public.roster (course_id, section_id, student_name, bits_id, email,
                               display_name, added_via)
    values (v_course, v_section, 'TA Person', '2023H1230001G',
            'ta.person@goa.bits-pilani.ac.in', 'TA P.', 'csv');
    raise exception 'FAIL: rostering a staff email should have raised ERR_ROLE_CONFLICT';
  exception when check_violation then
    raise notice '  ok — roster insert for a staff email rejected';
  end;

  -- Direction 2: roster row first, then a staff role for the same email.
  insert into public.roster (course_id, section_id, student_name, bits_id, email,
                             display_name, added_via)
  values (v_course, v_section, 'Real Student', '2023H1230002G',
          'h20230002@goa.bits-pilani.ac.in', 'Real S.', 'csv');

  begin
    insert into public.course_members (course_id, email, role)
    values (v_course, 'h20230002@goa.bits-pilani.ac.in', 'ta');
    raise exception 'FAIL: adding a rostered student as staff should have raised ERR_ROLE_CONFLICT';
  exception when check_violation then
    raise notice '  ok — staff insert for a rostered email rejected';
  end;

  -- One roster row per (course, email).
  begin
    insert into public.roster (course_id, section_id, student_name, bits_id, email,
                               display_name, added_via)
    values (v_course, v_section, 'Duplicate', '2023H1230003G',
            'h20230002@goa.bits-pilani.ac.in', 'Dup L.', 'csv');
    raise exception 'FAIL: a second roster row for the same course+email should be rejected';
  exception when unique_violation then
    raise notice '  ok — duplicate (course, email) rejected';
  end;

  raise notice 'PASS 3/8 — role conflict enforced from both directions';
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Section history is written automatically (§3.4.3, test 42)
-- ---------------------------------------------------------------------------
do $$
declare
  v_course uuid;
  v_secA uuid;
  v_secB uuid;
  v_roster uuid;
begin
  select id into v_course from public.courses where course_code = 'SMOKE101';
  select id into v_secA from public.sections where course_id = v_course and name = 'Section A';

  insert into public.sections (course_id, name)
  values (v_course, 'Section B') returning id into v_secB;

  select id into v_roster from public.roster
   where course_id = v_course and email = 'h20230002@goa.bits-pilani.ac.in';

  assert (select count(*) from public.roster_section_history where roster_id = v_roster) = 1,
    'a roster insert should open one section-history row';

  update public.roster set section_id = v_secB, moved_from_section_id = v_secA
   where id = v_roster;

  assert (select count(*) from public.roster_section_history where roster_id = v_roster) = 2,
    'a section move should open a second history row';
  assert (select count(*) from public.roster_section_history
           where roster_id = v_roster and to_at is null) = 1,
    'exactly one open history row should remain after a move';

  raise notice 'PASS 4/8 — section moves are history-logged automatically';
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. §5.4 — exactly one correct option (test 30)
-- ---------------------------------------------------------------------------
do $$
declare
  v_course uuid;
  v_bank uuid;
  v_version uuid;
  v_question uuid;
begin
  select id into v_course from public.courses where course_code = 'SMOKE101';

  insert into public.question_banks (course_id, title)
  values (v_course, 'Smoke bank') returning id into v_bank;

  insert into public.bank_versions (bank_id, version_no)
  values (v_bank, 0) returning id into v_version;

  insert into public.questions (bank_version_id, order_index, text_md)
  values (v_version, 0, 'Which is correct?') returning id into v_question;

  -- Zero correct options: the deferred trigger fires when constraints are
  -- forced immediate (or, in real use, at COMMIT).
  insert into public.question_options (question_id, order_index, text_md, is_correct)
  values (v_question, 0, 'A', false), (v_question, 1, 'B', false);

  begin
    set constraints all immediate;
    raise exception 'FAIL: a question with zero correct options should be rejected';
  exception when check_violation then
    raise notice '  ok — zero correct options rejected';
  end;

  update public.question_options set is_correct = true
   where question_id = v_question and order_index = 0;
  set constraints all immediate;

  -- Two correct options: caught immediately by the partial unique index, so a
  -- second correct option cannot exist even mid-transaction.
  begin
    update public.question_options set is_correct = true
     where question_id = v_question and order_index = 1;
    raise exception 'FAIL: a second correct option should be rejected';
  exception when unique_violation then
    raise notice '  ok — second correct option rejected by the partial unique index';
  end;

  raise notice 'PASS 5/8 — exactly one correct option enforced';
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Published bank versions are immutable (§9.2)
-- ---------------------------------------------------------------------------
do $$
declare
  v_version uuid;
  v_question uuid;
begin
  select v.id into v_version
    from public.bank_versions v
    join public.question_banks b on b.id = v.bank_id
   where b.title = 'Smoke bank';

  update public.bank_versions
     set is_published = true, published_at = now()
   where id = v_version;

  begin
    insert into public.questions (bank_version_id, order_index, text_md)
    values (v_version, 1, 'Sneaky late edit');
    raise exception 'FAIL: editing a published version should be rejected';
  exception when check_violation then
    raise notice '  ok — question insert into a published version rejected';
  end;

  select id into v_question from public.questions where bank_version_id = v_version limit 1;

  begin
    update public.question_options set text_md = 'edited' where question_id = v_question;
    raise exception 'FAIL: editing options of a published version should be rejected';
  exception when check_violation then
    raise notice '  ok — option edit in a published version rejected';
  end;

  raise notice 'PASS 6/8 — published versions are immutable';
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. One open access request per student per course (§3.5.1, test 18)
-- ---------------------------------------------------------------------------
do $$
declare v_course uuid;
begin
  select id into v_course from public.courses where course_code = 'SMOKE101';

  insert into public.access_requests (course_id, requester_email)
  values (v_course, 'stuck.student@goa.bits-pilani.ac.in');

  begin
    insert into public.access_requests (course_id, requester_email)
    values (v_course, 'stuck.student@goa.bits-pilani.ac.in');
    raise exception 'FAIL: a second pending request for the same course should be rejected';
  exception when unique_violation then
    raise notice '  ok — second pending request rejected';
  end;

  -- A resolved request must not block a future one.
  update public.access_requests set status = 'declined', resolved_at = now()
   where course_id = v_course and requester_email = 'stuck.student@goa.bits-pilani.ac.in';

  insert into public.access_requests (course_id, requester_email)
  values (v_course, 'stuck.student@goa.bits-pilani.ac.in');

  raise notice 'PASS 7/8 — pending-request uniqueness holds without blocking retries';
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Realtime scope (§12) and the watchdog schedule (§4.3)
--
-- The realtime check is the important one. "Realtime accidentally enabled on
-- answers" is rated Critical in the risk register because it publishes the
-- answer key to every phone in the room.
-- ---------------------------------------------------------------------------
do $$
declare v_bad text;
begin
  select string_agg(table_name, ', ') into v_bad
    from public.assert_realtime_scope() where not ok;

  assert v_bad is null,
    format('realtime is enabled on tables it must not be: %s', v_bad);

  raise notice '  ok — realtime limited to sessions and access_requests';

  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'quizzr-watchdog') then
      raise notice '  ok — watchdog scheduled at: %',
        (select schedule from cron.job where jobname = 'quizzr-watchdog');
    else
      raise warning '  watchdog job MISSING — re-run the scheduling block in migration 0008';
    end if;
  else
    raise warning '  pg_cron not installed — enable it, then re-run migration 0008''s DO block';
  end if;

  raise notice 'PASS 8/8 — realtime scope and watchdog';
end;
$$;

do $$ begin raise notice 'ALL PHASE 0 CHECKS PASSED (rolling back)'; end; $$;

rollback;
