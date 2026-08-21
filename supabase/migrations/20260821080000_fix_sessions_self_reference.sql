-- ============================================================================
-- 0016 — Fix: a SELECT policy on sessions must not look the row up by its own id
--
-- Symptom: an owner creating a session got
--   "new row violates row-level security policy for table sessions"
-- even though has_capability(...) evaluated to true for that course, and the
-- same INSERT succeeded when run directly in SQL.
--
-- Cause, in two parts.
--
-- 1. The client inserts with `.select('id')`, which makes it INSERT … RETURNING.
--    PostgreSQL applies the table's SELECT policies to rows returned that way,
--    so a session cannot be created unless the creator can also read it back.
--
-- 2. sessions_staff_read was written as
--        has_capability(session_course_id(id), 'view_analytics')
--    and session_course_id() resolves the course by querying sessions BY ITS OWN
--    ID. The function is STABLE, so it sees the snapshot as of the start of the
--    statement — which does not contain the row that same statement is
--    inserting. It therefore returned NULL, has_capability(NULL, …) was false,
--    and the RETURNING check failed.
--
-- The failure mode is nasty because the INSERT itself was legal: only the
-- read-back was refused, and the error message points at the write.
--
-- Fix: derive the course from the row's own quiz_id column instead of
-- re-reading the row. quizzes is a different table whose rows already exist, so
-- it is fully visible in the statement snapshot, and the column is available on
-- the new row.
--
-- Rule for this codebase: a policy on table X must never resolve X by X.id.
-- Reach for a column on the row, or for another table. Self-lookup works for
-- plain SELECT and silently breaks INSERT … RETURNING.
-- ============================================================================

-- Course of a session, derived from a column rather than from a self-lookup.
create or replace function public.course_of_quiz(p_quiz_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select course_id from public.quizzes where id = p_quiz_id
$$;

drop policy if exists sessions_staff_read on public.sessions;
create policy sessions_staff_read on public.sessions
  for select to authenticated
  using (public.has_capability(public.course_of_quiz(quiz_id), 'view_analytics'));

drop policy if exists sessions_staff_write on public.sessions;
create policy sessions_staff_write on public.sessions
  for all to authenticated
  using (public.has_capability(public.course_of_quiz(quiz_id), 'manage_course'))
  with check (public.has_capability(public.course_of_quiz(quiz_id), 'manage_course'));

-- ----------------------------------------------------------------------------
-- session_questions has the same INSERT … RETURNING exposure. Its policy reads
-- session_course_id(session_id), which resolves a DIFFERENT table's row that
-- already exists — so it is snapshot-safe and correct as written. It is
-- rewritten only to drop the extra hop through sessions.
-- ----------------------------------------------------------------------------
create or replace function public.course_of_session(p_session_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select q.course_id
    from public.sessions s
    join public.quizzes q on q.id = s.quiz_id
   where s.id = p_session_id
$$;

drop policy if exists session_questions_staff_all on public.session_questions;
create policy session_questions_staff_all on public.session_questions
  for all to authenticated
  using (public.has_capability(public.course_of_session(session_id), 'view_analytics'))
  with check (public.has_capability(public.course_of_session(session_id), 'run_sessions'));

-- ----------------------------------------------------------------------------
-- Prove the exact path that failed: insert a session AND read it back in one
-- statement, as the authenticated role.
-- ----------------------------------------------------------------------------
do $$
declare
  v_course uuid; v_section uuid; v_bank uuid; v_version uuid; v_quiz uuid;
  v_user uuid := gen_random_uuid();
  v_email text := 'rls.probe.session@goa.bits-pilani.ac.in';
  v_id uuid;
begin
  insert into public.courses (course_code, course_name)
  values ('__session_probe__', 'probe') returning id into v_course;
  insert into public.course_settings (course_id) values (v_course);
  insert into public.course_members (course_id, user_id, email, role)
  values (v_course, v_user, v_email, 'owner');
  insert into public.sections (course_id, name) values (v_course, 'A') returning id into v_section;
  insert into public.question_banks (course_id, title) values (v_course, 'probe') returning id into v_bank;
  insert into public.bank_versions (bank_id, version_no, is_published, published_at)
  values (v_bank, 0, true, now()) returning id into v_version;
  insert into public.quizzes (course_id, title, bank_version_id)
  values (v_course, 'probe', v_version) returning id into v_quiz;

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_user::text, 'email', v_email, 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  -- The statement that used to fail: INSERT with a RETURNING clause.
  insert into public.sessions (quiz_id, section_id, join_code, state)
  values (v_quiz, v_section, 'PROBEA', 'LOBBY')
  returning id into v_id;

  assert v_id is not null, 'session insert returned no row';

  -- And the row must be readable afterwards, which is the same policy path.
  perform 1 from public.sessions where id = v_id;
  assert found, 'session was inserted but is not readable by its creator';

  reset role;
  delete from public.courses where id = v_course;

  raise notice 'sessions INSERT ... RETURNING works for a course owner';
end;
$$;
