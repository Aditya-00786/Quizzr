-- ---------------------------------------------------------------------------
-- The bank becomes a POOL, and timing becomes a property of the quiz.
--
-- Two changes that belong together.
--
-- 1. A quiz no longer delivers every question in its bound bank version. It
--    carries a question_count, and each section is dealt its own draw from the
--    pool — preferring questions no other section of that quiz has been given,
--    so a paper leaking out of the first room is worth as little as possible in
--    the next. The draw itself is core/questionDraw.ts, run by the create_session
--    Edge Function; this migration provides the columns it reads and the lock
--    that stops the rules changing underneath a quiz already being sat.
--
-- 2. Per-question time limits and base points are gone. They were nullable
--    overrides on bank-level defaults, and asking for them per question while
--    authoring was the cumbersome part. Timing is now one number on the quiz.
--
--    Base points is removed entirely rather than moved. Since the boards report
--    correct-of-delivered (delta 27), points are internal to ranking only — the
--    absolute scale is unobservable, so a per-quiz knob for it would be a
--    setting with no visible effect. It is a constant in core/scoring instead.
--
-- DESTRUCTIVE: the four dropped columns hold data on the hosted project. Already
-- delivered questions are unaffected, because session_questions.snapshot froze
-- their timing at delivery and scoring reads the snapshot. What is lost is any
-- per-question override that had not been delivered yet.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Quiz-level delivery settings.
-- ---------------------------------------------------------------------------
alter table public.quizzes
  add column if not exists question_count integer,
  add column if not exists time_limit_ms  integer,
  add column if not exists transition_ms  integer;

-- Backfill reproduces today's behaviour exactly: every question in the bound
-- version, at the bank's default timing. So no existing quiz changes shape.
update public.quizzes q
   set question_count = coalesce(
         (select count(*) from public.questions qs where qs.bank_version_id = q.bank_version_id),
         1)
 where q.question_count is null;

update public.quizzes q
   set time_limit_ms = coalesce(
         (select b.default_time_limit_ms
            from public.bank_versions bv
            join public.question_banks b on b.id = bv.bank_id
           where bv.id = q.bank_version_id),
         45000)
 where q.time_limit_ms is null;

-- 5 seconds, which is what the control panel has been sending all along
-- (TRANSITION_COUNTDOWN_MS). Now configurable per quiz instead of compiled in.
update public.quizzes set transition_ms = 5000 where transition_ms is null;

-- A quiz with no questions in its version would have backfilled to 1 above; the
-- check below then holds, and create_session refuses it with a clear error
-- rather than the constraint firing.
alter table public.quizzes
  alter column question_count set not null,
  alter column time_limit_ms  set not null,
  alter column transition_ms  set not null;

-- Timing gets defaults, because 45s and a 5s gap are defensible for any quiz.
-- question_count deliberately gets none: it depends on the pool and on what the
-- instructor wants delivered, and a silent default would deliver the wrong
-- number of questions rather than refusing.
alter table public.quizzes
  alter column time_limit_ms set default 45000,
  alter column transition_ms set default 5000;

alter table public.quizzes
  add constraint quizzes_question_count_check check (question_count between 1 and 200),
  add constraint quizzes_time_limit_check     check (time_limit_ms between 5000 and 300000),
  -- Zero is allowed: some instructors will want no gap at all.
  add constraint quizzes_transition_check     check (transition_ms between 0 and 60000);

comment on column public.quizzes.question_count is
  'How many questions each section sits, drawn from the bound bank version. '
  'The same for every section, so marks stay on one scale (§6.3).';

-- ---------------------------------------------------------------------------
-- 2. Hand-picked questions, per section.
--
-- The instructor''s INTENT, kept separate from session_questions, which is the
-- delivery record. A section with rows here skips the draw; a section without
-- them is drawn, and the draw treats these as already used so mixing the two
-- does not undo the overlap avoidance.
-- ---------------------------------------------------------------------------
create table if not exists public.quiz_section_questions (
  quiz_id     uuid not null references public.quizzes(id) on delete cascade,
  section_id  uuid not null references public.sections(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  added_by    uuid references auth.users(id),
  added_at    timestamptz not null default now(),
  primary key (quiz_id, section_id, question_id)
);

comment on table public.quiz_section_questions is
  'Manual per-section question choice. Overrides the random draw for that '
  'section only. Order is not stored: the delivered order is shuffled at '
  'session creation like any other draw.';

alter table public.quiz_section_questions enable row level security;
grant select, insert, delete on public.quiz_section_questions to authenticated;

create policy quiz_section_questions_staff_read on public.quiz_section_questions
  for select to authenticated
  using (public.has_capability(
    (select course_id from public.quizzes where id = quiz_id), 'view_analytics'));

-- Setting the questions for a quiz is scheduling work, which §3.1 gives to
-- owners and co-instructors via manage_course — not to a TA who runs sessions.
create policy quiz_section_questions_staff_write on public.quiz_section_questions
  for insert to authenticated
  with check (public.has_capability(
    (select course_id from public.quizzes where id = quiz_id), 'manage_course'));

create policy quiz_section_questions_staff_delete on public.quiz_section_questions
  for delete to authenticated
  using (public.has_capability(
    (select course_id from public.quizzes where id = quiz_id), 'manage_course'));

-- ---------------------------------------------------------------------------
-- 3. The settings lock.
--
-- Settings are editable until a section actually STARTS the quiz, not until a
-- session is created. Sessions get created the day before (the runbook says so),
-- and locking then would punish preparing in advance. An unstarted session has
-- delivered nothing, so its draw can be thrown away and redone.
-- ---------------------------------------------------------------------------
create or replace function public.quiz_settings_locked(p_quiz_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.sessions s
     where s.quiz_id = p_quiz_id
       and s.deleted_at is null
       and s.started_at is not null
  )
$$;

revoke all on function public.quiz_settings_locked(uuid) from public;
grant execute on function public.quiz_settings_locked(uuid) to authenticated;

comment on function public.quiz_settings_locked(uuid) is
  'True once any section has started this quiz. Settings and manual question '
  'choices are frozen from that moment, because changing them would put '
  'sections on different papers or different counts.';

-- ---------------------------------------------------------------------------
-- update_quiz_settings — the editable-until-started path.
--
-- Returns the sessions whose draws are now stale, so the caller can redraw them.
-- It does not redraw here: the draw lives in core/ and runs in the Edge
-- Function, and duplicating it in SQL would be the second implementation §2.2
-- exists to prevent.
-- ---------------------------------------------------------------------------
create or replace function public.update_quiz_settings(
  p_quiz_id        uuid,
  p_title          text default null,
  p_question_count integer default null,
  p_time_limit_ms  integer default null,
  p_transition_ms  integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid;
  v_pool      integer;
  v_count     integer;
  v_stale     uuid[];
begin
  select course_id into v_course_id from public.quizzes where id = p_quiz_id and deleted_at is null;
  if v_course_id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_QUIZ');
  end if;

  if not public.has_capability(v_course_id, 'manage_course') then
    return jsonb_build_object('ok', false, 'error', 'ERR_FORBIDDEN');
  end if;

  if public.quiz_settings_locked(p_quiz_id) then
    return jsonb_build_object('ok', false, 'error', 'ERR_QUIZ_STARTED');
  end if;

  -- A count the pool cannot satisfy is refused here, while the instructor is
  -- looking at the form, rather than when a section is opened in a lecture.
  select count(*) into v_pool
    from public.questions qs
    join public.quizzes q on q.bank_version_id = qs.bank_version_id
   where q.id = p_quiz_id;

  v_count := coalesce(p_question_count, (select question_count from public.quizzes where id = p_quiz_id));
  if v_count > v_pool then
    return jsonb_build_object('ok', false, 'error', 'ERR_COUNT_EXCEEDS_POOL', 'poolSize', v_pool);
  end if;

  update public.quizzes
     set title          = coalesce(p_title, title),
         question_count = coalesce(p_question_count, question_count),
         time_limit_ms  = coalesce(p_time_limit_ms, time_limit_ms),
         transition_ms  = coalesce(p_transition_ms, transition_ms)
   where id = p_quiz_id;

  select coalesce(array_agg(s.id), '{}') into v_stale
    from public.sessions s
   where s.quiz_id = p_quiz_id and s.deleted_at is null and s.started_at is null;

  insert into public.audit_log (actor_id, actor_email, action, course_id, payload)
  values (auth.uid(), public.auth_email(), 'quiz.settings_update', v_course_id,
          jsonb_build_object('quizId', p_quiz_id, 'questionCount', p_question_count,
                             'timeLimitMs', p_time_limit_ms, 'transitionMs', p_transition_ms));

  return jsonb_build_object('ok', true, 'staleSessionIds', v_stale, 'poolSize', v_pool);
end;
$$;

revoke all on function public.update_quiz_settings(uuid, text, integer, integer, integer) from public;
grant execute on function public.update_quiz_settings(uuid, text, integer, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Drop the per-question timing. See the DESTRUCTIVE note at the top.
-- ---------------------------------------------------------------------------
alter table public.questions
  drop column if exists time_limit_ms,
  drop column if exists base_points;

alter table public.question_banks
  drop column if exists default_time_limit_ms,
  drop column if exists default_base_points;
