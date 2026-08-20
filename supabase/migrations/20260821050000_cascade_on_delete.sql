-- ============================================================================
-- 0013 — Make course deletion actually cascade
-- PRD §10 ("Course deletion cascades and requires typed confirmation")
--
-- Symptom: `delete from courses where id = …` failed with
--   "update or delete on table sections violates foreign key constraint
--    sessions_section_id_fkey ... still referenced from table sessions"
--
-- Cause: twelve foreign keys were left at the default ON DELETE NO ACTION.
-- NO ACTION is only postponed to the end of the statement when the constraint
-- is declared DEFERRABLE; these are not, so each is checked immediately. A
-- course delete cascades to `sections` and to `quizzes` in an unspecified
-- sibling order, and if sections goes first, the sessions still pointing at it
-- abort the whole statement.
--
-- This was silently breaking the RLS harness teardown as well, which is why the
-- harness now asserts on its own cleanup.
--
-- Policy applied below:
--   CASCADE  — the child cannot meaningfully exist without the parent
--   SET NULL — the column is a reference, and the row outlives the target
--
-- Note this is about HARD deletion only. The normal path for courses, quizzes
-- and sessions is the soft delete of §10 (deleted_at + 30-day recovery window),
-- and for students it is roster.removed_at, which is what keeps "removing a
-- student does not delete their historical answers" (§9.1) true.
-- ============================================================================

-- ---- children of sections -------------------------------------------------
alter table public.sessions
  drop constraint sessions_section_id_fkey,
  add  constraint sessions_section_id_fkey
       foreign key (section_id) references public.sections(id) on delete cascade;

alter table public.roster
  drop constraint roster_section_id_course_id_fkey,
  add  constraint roster_section_id_course_id_fkey
       foreign key (section_id, course_id) references public.sections(id, course_id)
       on delete cascade;

alter table public.roster_section_history
  drop constraint roster_section_history_section_id_fkey,
  add  constraint roster_section_history_section_id_fkey
       foreign key (section_id) references public.sections(id) on delete cascade;

-- Where a student came FROM is a historical note, not a dependency.
alter table public.roster
  drop constraint roster_moved_from_section_id_fkey,
  add  constraint roster_moved_from_section_id_fkey
       foreign key (moved_from_section_id) references public.sections(id) on delete set null;

-- ---- children of roster ---------------------------------------------------
alter table public.answers
  drop constraint answers_student_id_fkey,
  add  constraint answers_student_id_fkey
       foreign key (student_id) references public.roster(id) on delete cascade;

alter table public.session_participants
  drop constraint session_participants_student_id_fkey,
  add  constraint session_participants_student_id_fkey
       foreign key (student_id) references public.roster(id) on delete cascade;

-- Declined and blocked requests are retained for audit — they are the record of
-- who was refused and why (§10) — so the request outlives the roster row it was
-- bound to.
alter table public.access_requests
  drop constraint access_requests_bound_roster_id_fkey,
  add  constraint access_requests_bound_roster_id_fkey
       foreign key (bound_roster_id) references public.roster(id) on delete set null;

-- ---- children of questions / options --------------------------------------
alter table public.answers
  drop constraint answers_question_id_fkey,
  add  constraint answers_question_id_fkey
       foreign key (question_id) references public.questions(id) on delete cascade;

alter table public.answers
  drop constraint answers_option_id_fkey,
  add  constraint answers_option_id_fkey
       foreign key (option_id) references public.question_options(id) on delete cascade;

alter table public.session_questions
  drop constraint session_questions_question_id_fkey,
  add  constraint session_questions_question_id_fkey
       foreign key (question_id) references public.questions(id) on delete cascade;

-- The live-question pointer is transient state, not a dependency.
alter table public.sessions
  drop constraint sessions_current_question_id_fkey,
  add  constraint sessions_current_question_id_fkey
       foreign key (current_question_id) references public.questions(id) on delete set null;

-- ---- quizzes → bank_versions ----------------------------------------------
-- CASCADE is required rather than merely convenient: quizzes and question_banks
-- are both direct children of courses, so a course delete reaches bank_versions
-- and quizzes in an unspecified order. Anything blocking here makes course
-- deletion succeed or fail depending on that order.
alter table public.quizzes
  drop constraint quizzes_bank_version_id_fkey,
  add  constraint quizzes_bank_version_id_fkey
       foreign key (bank_version_id) references public.bank_versions(id) on delete cascade;

-- ----------------------------------------------------------------------------
-- Prove it: build a course with the full object graph and hard-delete it.
-- ----------------------------------------------------------------------------
do $$
declare
  c uuid; s uuid; b uuid; v uuid; q uuid; qz uuid; ses uuid; r uuid; o uuid;
  v_left integer;
begin
  insert into public.courses (course_code, course_name)
  values ('__cascade_probe__', 'probe') returning id into c;
  insert into public.course_settings (course_id) values (c);
  insert into public.sections (course_id, name) values (c, 'A') returning id into s;
  insert into public.roster (course_id, section_id, student_name, email, display_name, added_via)
  values (c, s, 'Probe Student', 'probe.cascade@goa.bits-pilani.ac.in', 'Probe S.', 'csv')
  returning id into r;
  insert into public.question_banks (course_id, title) values (c, 'probe') returning id into b;
  insert into public.bank_versions (bank_id, version_no) values (b, 0) returning id into v;
  insert into public.questions (bank_version_id, order_index, text_md)
  values (v, 0, 'probe?') returning id into q;
  insert into public.question_options (question_id, order_index, text_md, is_correct)
  values (q, 0, 'a', true), (q, 1, 'b', false);
  set constraints all immediate;
  select id into o from public.question_options where question_id = q and order_index = 0;

  insert into public.quizzes (course_id, title, bank_version_id)
  values (c, 'probe quiz', v) returning id into qz;
  insert into public.sessions (quiz_id, section_id, join_code, state, current_question_id)
  values (qz, s, 'CASCAD', 'QUESTION_ACTIVE', q) returning id into ses;
  insert into public.session_questions (session_id, question_id, order_index, snapshot)
  values (ses, q, 0, '{}'::jsonb);
  insert into public.session_participants (session_id, student_id, display_name)
  values (ses, r, 'Probe S.');
  insert into public.answers (session_id, question_id, student_id, option_id)
  values (ses, q, r, o);
  insert into public.access_requests (course_id, requester_email, bound_roster_id, status)
  values (c, 'someone.else@goa.bits-pilani.ac.in', r, 'approved');
  insert into public.course_standings (course_id, student_id) values (c, r);

  -- The single statement that used to fail.
  delete from public.courses where id = c;

  select count(*) into v_left from public.sessions where id = ses;
  assert v_left = 0, 'sessions survived the course delete';
  select count(*) into v_left from public.answers where session_id = ses;
  assert v_left = 0, 'answers survived the course delete';
  select count(*) into v_left from public.roster where id = r;
  assert v_left = 0, 'roster survived the course delete';

  raise notice 'course deletion cascades through the full object graph';
end;
$$;
