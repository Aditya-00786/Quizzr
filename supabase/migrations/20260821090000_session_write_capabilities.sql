-- ============================================================================
-- 0017 — Split the sessions write policy by capability
-- PRD §3.1
--
-- Symptom: a TA opening a session got
--   "new row violates row-level security policy for table sessions"
--
-- Cause: sessions_staff_write was a single FOR ALL policy requiring
-- manage_course. That conflates two different powers from the §3.1 matrix:
--
--   Course settings, sections, quiz schedule   owner ✓  co-instructor ✓  TA ✗
--   Launch and run sessions, open projector    owner ✓  co-instructor ✓  TA ✓
--   Delete sessions, quizzes, or courses       owner ✓  co-instructor ✗  TA ✗
--
-- Opening a session is the second row, not the first. A TA is expected to run
-- the session — that is most of what a TA is for here — and deletion is
-- owner-only, which the old policy also got wrong in the other direction by
-- letting a co-instructor delete.
--
-- Split into three policies, one per command, each naming its own capability.
-- Note that sessions.state remains unwritable from the client regardless:
-- advance_session (service role) is the only transition authority (§4.3).
-- ============================================================================

drop policy if exists sessions_staff_write on public.sessions;

create policy sessions_staff_insert on public.sessions
  for insert to authenticated
  with check (public.has_capability(public.course_of_quiz(quiz_id), 'run_sessions'));

create policy sessions_staff_update on public.sessions
  for update to authenticated
  using (public.has_capability(public.course_of_quiz(quiz_id), 'run_sessions'))
  with check (public.has_capability(public.course_of_quiz(quiz_id), 'run_sessions'));

-- Deleting a session retroactively changes standings (§10), so it sits with
-- deletion, not with running.
create policy sessions_staff_delete on public.sessions
  for delete to authenticated
  using (public.has_capability(public.course_of_quiz(quiz_id), 'delete_entities'));

-- ----------------------------------------------------------------------------
-- Prove all three roles land where §3.1 puts them.
-- ----------------------------------------------------------------------------
do $$
declare
  v_course uuid; v_section uuid; v_bank uuid; v_version uuid; v_quiz uuid;
  v_ta uuid := gen_random_uuid();
  v_co uuid := gen_random_uuid();
  v_session uuid;
  v_ok boolean;
begin
  insert into public.courses (course_code, course_name)
  values ('__caps_probe__', 'probe') returning id into v_course;
  insert into public.course_settings (course_id) values (v_course);
  insert into public.sections (course_id, name) values (v_course, 'A') returning id into v_section;
  insert into public.course_members (course_id, user_id, email, role) values
    (v_course, v_ta, 'probe.ta@goa.bits-pilani.ac.in', 'ta'),
    (v_course, v_co, 'probe.co@goa.bits-pilani.ac.in', 'co_instructor');
  insert into public.question_banks (course_id, title) values (v_course, 'p') returning id into v_bank;
  insert into public.bank_versions (bank_id, version_no, is_published, published_at)
  values (v_bank, 0, true, now()) returning id into v_version;
  insert into public.quizzes (course_id, title, bank_version_id)
  values (v_course, 'p', v_version) returning id into v_quiz;

  -- A TA can open a session.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_ta::text, 'email', 'probe.ta@goa.bits-pilani.ac.in',
                      'role','authenticated')::text, true);
  set local role authenticated;
  insert into public.sessions (quiz_id, section_id, join_code, state)
  values (v_quiz, v_section, 'CAPSTA', 'LOBBY')
  returning id into v_session;
  assert v_session is not null, 'a TA must be able to open a session';

  -- ...but not delete one.
  v_ok := true;
  begin
    delete from public.sessions where id = v_session;
    -- RLS makes a forbidden delete affect zero rows rather than raise.
    if not exists (select 1 from public.sessions where id = v_session) then
      v_ok := false;
    end if;
  exception when insufficient_privilege then null;
  end;
  reset role;
  assert v_ok, 'a TA must not be able to delete a session';

  -- A co-instructor cannot delete either.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_co::text, 'email', 'probe.co@goa.bits-pilani.ac.in',
                      'role','authenticated')::text, true);
  set local role authenticated;
  delete from public.sessions where id = v_session;
  reset role;
  assert exists (select 1 from public.sessions where id = v_session),
    'a co-instructor must not be able to delete a session';

  delete from public.courses where id = v_course;
  raise notice 'session write capabilities match the §3.1 matrix';
end;
$$;
