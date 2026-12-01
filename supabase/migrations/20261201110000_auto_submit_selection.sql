-- ============================================================================
-- A selection still on the phone when time runs out is submitted for the
-- student.
--
-- Choosing and submitting are separate steps on the phone (a tap can be changed
-- until Submit), so a student who chose and ran out of time before pressing
-- Submit used to score as unanswered. Submitting from the phone at the deadline
-- cannot fix that reliably: the live control closes the question the moment
-- its clock reaches zero, and a phone that has gone to sleep runs no code at
-- all — an iPhone can lock itself thirty seconds into a minute-long question.
--
-- So the selection is kept on the server as the student makes it (a draft),
-- and when the question closes — at its deadline, closed early by the
-- instructor, or everyone answered — advance_session turns each draft that has
-- no submitted answer into the student's answer, before the question is
-- scored. Its time is when the student made that choice.
--
-- A draft is held to the same rules as a submission: the caller's own
-- enrolment in this section, the question still live, not past the deadline
-- (plus the same grace), an option of this question. Nobody reads drafts: there
-- is no grant on the table, only these two functions.
-- ============================================================================

create table public.answer_drafts (
  session_id  uuid not null references public.sessions(id) on delete cascade,
  question_id uuid not null references public.questions(id),
  student_id  uuid not null references public.roster(id),
  option_id   uuid not null references public.question_options(id),
  updated_at  timestamptz not null default now(),
  primary key (session_id, question_id, student_id)
);

alter table public.answer_drafts enable row level security;
-- No policies and no grants: only the security-definer functions below, and
-- the service role, ever touch it.
revoke all on public.answer_drafts from public, anon, authenticated;

comment on table public.answer_drafts is
  'The option each student has selected but not submitted, per live question. '
  'Promoted to answers when the question closes (promote_answer_drafts), then '
  'deleted. Never readable by students or staff.';

alter table public.answers
  add column if not exists auto_submitted boolean not null default false;

comment on column public.answers.auto_submitted is
  'True when the student selected this option but did not press Submit before '
  'the question closed, and the selection was submitted for them.';

-- ---------------------------------------------------------------------------
-- save_answer_draft — the phone calls this as the student chooses.
-- ---------------------------------------------------------------------------
create or replace function public.save_answer_draft(
  p_session_id  uuid,
  p_question_id uuid,
  p_option_id   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session   public.sessions;
  v_course_id uuid;
  v_student   uuid;
  v_grace_ms  integer := public.config_int('late_submit_grace_ms');
begin
  select * into v_session from public.sessions
   where id = p_session_id and deleted_at is null;
  if v_session.id is null then
    return jsonb_build_object('saved', false, 'reason', 'ERR_NO_SESSION');
  end if;

  -- The same checks, in the same order, as submit_answer.
  select course_id into v_course_id from public.quizzes where id = v_session.quiz_id;
  select id into v_student
    from public.roster
   where course_id = v_course_id
     and email = public.auth_email()
     and removed_at is null;
  if v_student is null then
    return jsonb_build_object('saved', false, 'reason', 'ERR_NOT_ENROLLED');
  end if;

  if not exists (
    select 1 from public.roster
     where id = v_student and section_id = v_session.section_id
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_WRONG_SECTION');
  end if;

  if v_session.state <> 'QUESTION_ACTIVE'
     or v_session.current_question_id is null
     or v_session.current_question_id <> p_question_id
  then
    return jsonb_build_object('saved', false, 'reason', 'ERR_NOT_ACTIVE');
  end if;

  if now() > v_session.deadline_at + make_interval(secs => v_grace_ms / 1000.0) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_LATE');
  end if;

  if not exists (
    select 1 from public.question_options
     where id = p_option_id and question_id = p_question_id
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_BAD_OPTION');
  end if;

  -- Only someone in the room has a selection worth keeping: a draft from a
  -- student who never joined would become an answer the room never counted.
  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and student_id = v_student
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_NOT_JOINED');
  end if;

  -- Already submitted: the submission is final, a later tap changes nothing.
  if exists (
    select 1 from public.answers
     where session_id = p_session_id and question_id = p_question_id and student_id = v_student
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ALREADY_RECORDED');
  end if;

  insert into public.answer_drafts (session_id, question_id, student_id, option_id, updated_at)
  values (p_session_id, p_question_id, v_student, p_option_id, now())
  on conflict (session_id, question_id, student_id)
  do update set option_id = excluded.option_id, updated_at = excluded.updated_at;

  return jsonb_build_object('saved', true);
end;
$$;

revoke all on function public.save_answer_draft(uuid, uuid, uuid) from public, anon;
grant execute on function public.save_answer_draft(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- promote_answer_drafts — advance_session calls this as a question closes,
-- before it scores the question. Service role only.
--
-- A submitted answer always wins: a draft only becomes an answer where the
-- student submitted nothing. Its server_received_at is when the student made
-- the choice, so it is scored on that time like any other answer. The answer
-- insert trigger keeps answered_count true, as for a submission.
-- ---------------------------------------------------------------------------
create or replace function public.promote_answer_drafts(p_session_id uuid, p_question_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_promoted integer;
begin
  insert into public.answers
    (session_id, question_id, student_id, option_id, server_received_at, auto_submitted)
  select d.session_id, d.question_id, d.student_id, d.option_id, d.updated_at, true
    from public.answer_drafts d
   where d.session_id = p_session_id
     and d.question_id = p_question_id
  on conflict (session_id, question_id, student_id) do nothing;
  get diagnostics v_promoted = row_count;

  delete from public.answer_drafts
   where session_id = p_session_id and question_id = p_question_id;

  return v_promoted;
end;
$$;

revoke all on function public.promote_answer_drafts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.promote_answer_drafts(uuid, uuid) to service_role;
