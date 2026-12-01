-- ============================================================================
-- Per-question time and explanations, and importing a bank from a spreadsheet.
--
-- 1. Time moves back onto the question. Teachers write banks in Excel, and the
--    time a question needs depends on the question: a harder one gets longer.
--    The quiz's single time_limit_ms is no longer read (create_session copies
--    each question's own time into its snapshot); the column stays until the
--    updated function is deployed everywhere, then a later migration drops it.
--
--    Sections are dealt different draws from a pool, so two sections of one
--    quiz can now run to slightly different lengths. Each question still gets
--    the same time in every room, which is the fairness that matters.
--
-- 2. An optional explanation per question. It gives the answer away, so it is
--    read only where the answer is already out: the projector's stats screen
--    (session_questions is staff-only), the phones' answer screen (the reveal
--    payload, written only when the question closes) and the student's
--    breakdown once results are published. get_active_question never returns it.
--
-- 3. import_questions: a whole sheet in one transaction, added after the
--    draft's questions or replacing them, all or nothing.
--
-- NOT destructive: two columns added, one function added, one replaced.
-- ============================================================================

alter table public.questions
  add column if not exists time_limit_ms  integer,
  add column if not exists explanation_md text;

-- ---------------------------------------------------------------------------
-- Backfill: every existing question takes the time of the quiz that delivers
-- it (the newest, if several do), else of the newest quiz on its bank (a draft
-- is never bound, but its published siblings are), else 30 seconds. So no quiz
-- that exists today changes length.
--
-- Published versions are immutable, and the trigger that enforces it would
-- refuse this update. It is switched off for this one statement only; the
-- migration runs in a single transaction holding a lock on the table, so no
-- other write can get through while it is off.
-- ---------------------------------------------------------------------------
alter table public.questions disable trigger questions_immutable_when_published;

update public.questions qs
   set time_limit_ms = coalesce(
         (select q.time_limit_ms
            from public.quizzes q
           where q.bank_version_id = qs.bank_version_id
             and q.deleted_at is null
           order by q.created_at desc
           limit 1),
         (select q.time_limit_ms
            from public.bank_versions mine
            join public.bank_versions sibling on sibling.bank_id = mine.bank_id
            join public.quizzes q on q.bank_version_id = sibling.id
           where mine.id = qs.bank_version_id
             and q.deleted_at is null
           order by q.created_at desc
           limit 1),
         30000)
 where qs.time_limit_ms is null;

alter table public.questions enable trigger questions_immutable_when_published;

-- The app always sends a time. The default is for a browser tab still running
-- the previous build, so saving a question there does not fail outright.
alter table public.questions
  alter column time_limit_ms set default 30000,
  alter column time_limit_ms set not null;

alter table public.questions
  add constraint questions_time_limit_check
    check (time_limit_ms between 5000 and 300000),
  -- One spelling of "no explanation": null, never an empty or blank string.
  add constraint questions_explanation_not_blank
    check (explanation_md is null or length(btrim(explanation_md)) > 0);

comment on column public.questions.time_limit_ms is
  'How long this question stays open, set by its author (5–300 s). Copied into '
  'session_questions.snapshot when a section is dealt the question.';
comment on column public.questions.explanation_md is
  'Optional. Why the answer is right. Shown once the answer is out, on the '
  'projector and the phones, and to students in their breakdown after '
  'publishing; never during a question.';
comment on column public.quizzes.time_limit_ms is
  'NO LONGER READ: time is per question (questions.time_limit_ms). Kept until '
  'every deployed create_session reads the question''s time; then dropped.';

-- ---------------------------------------------------------------------------
-- import_questions — one spreadsheet, one transaction.
--
-- SECURITY INVOKER on purpose: it runs as the caller, so the bank's own RLS
-- (author_banks) decides whether they may write here, and the published-version
-- trigger still refuses a published version. It grants nothing the editor does
-- not already allow; it only makes a whole sheet land, or none of it.
--
-- The browser has already checked every row (core/questionSheet.ts) and shown
-- the teacher what is wrong. These checks repeat the essentials so a crafted
-- payload cannot store what the scorer does not understand, and name the
-- question by its position in the import.
-- ---------------------------------------------------------------------------
create or replace function public.import_questions(
  p_version_id uuid,
  p_mode       text,
  p_questions  jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_published boolean;
  v_next      integer;
  v_replaced  integer := 0;
  v_question  jsonb;
  v_option    jsonb;
  v_qid       uuid;
  v_n         integer := 0;
  v_o         integer;
  v_options   integer;
  v_correct   integer;
  v_time      integer;
begin
  if p_mode is null or p_mode not in ('add', 'replace') then
    return jsonb_build_object('ok', false, 'error', 'ERR_BAD_MODE');
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array'
     or jsonb_array_length(p_questions) = 0 then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_QUESTIONS');
  end if;
  if jsonb_array_length(p_questions) > 500 then
    return jsonb_build_object('ok', false, 'error', 'ERR_TOO_MANY');
  end if;

  -- Invisible under RLS unless the caller may author this bank.
  select is_published into v_published
    from public.bank_versions
   where id = p_version_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_FOUND');
  end if;
  if v_published then
    return jsonb_build_object('ok', false, 'error', 'ERR_VERSION_IMMUTABLE');
  end if;

  if p_mode = 'replace' then
    delete from public.questions where bank_version_id = p_version_id;
    get diagnostics v_replaced = row_count;
    v_next := 0;
  else
    select coalesce(max(order_index) + 1, 0) into v_next
      from public.questions
     where bank_version_id = p_version_id;
  end if;

  for v_question in select value from jsonb_array_elements(p_questions) loop
    v_n := v_n + 1;

    if length(btrim(coalesce(v_question ->> 'textMd', ''))) = 0 then
      raise exception 'ERR_IMPORT_INVALID: question % has no text', v_n;
    end if;

    v_options := case when jsonb_typeof(v_question -> 'options') = 'array'
                      then jsonb_array_length(v_question -> 'options') else 0 end;
    if v_options < 2 or v_options > 6 then
      raise exception 'ERR_IMPORT_INVALID: question % has % options, needs 2 to 6', v_n, v_options;
    end if;

    select count(*) into v_correct
      from jsonb_array_elements(v_question -> 'options') o
     where (o ->> 'isCorrect') = 'true';
    if v_correct <> 1 then
      raise exception 'ERR_IMPORT_INVALID: question % has % correct options, needs exactly 1', v_n, v_correct;
    end if;

    v_time := (v_question ->> 'timeLimitMs')::integer;
    if v_time is null or v_time < 5000 or v_time > 300000 then
      raise exception 'ERR_IMPORT_INVALID: question % has no valid time (5 to 300 seconds)', v_n;
    end if;

    v_qid := public.uuid_generate_v7();
    insert into public.questions (id, bank_version_id, order_index, text_md, time_limit_ms, explanation_md)
    values (
      v_qid,
      p_version_id,
      v_next + v_n - 1,
      btrim(v_question ->> 'textMd'),
      v_time,
      nullif(btrim(coalesce(v_question ->> 'explanationMd', '')), '')
    );

    v_o := 0;
    for v_option in select value from jsonb_array_elements(v_question -> 'options') loop
      if length(btrim(coalesce(v_option ->> 'textMd', ''))) = 0 then
        raise exception 'ERR_IMPORT_INVALID: question % has a blank option', v_n;
      end if;
      insert into public.question_options (id, question_id, order_index, text_md, is_correct)
      values (
        public.uuid_generate_v7(),
        v_qid,
        v_o,
        btrim(v_option ->> 'textMd'),
        (v_option ->> 'isCorrect') = 'true'
      );
      v_o := v_o + 1;
    end loop;
  end loop;

  return jsonb_build_object('ok', true, 'imported', v_n, 'replaced', v_replaced);
end;
$$;

revoke all on function public.import_questions(uuid, text, jsonb) from public, anon;
grant execute on function public.import_questions(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- my_quiz_review, now with each question's explanation. Unchanged otherwise:
-- the explanation is released on exactly the same rule as the rest of the
-- breakdown (standings visible, an ENDED session the caller sat).
-- ---------------------------------------------------------------------------
create or replace function public.my_quiz_review(p_quiz_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_quiz      public.quizzes;
  v_student   uuid;
  v_visible   boolean;
  v_session   public.sessions;
  v_part      public.session_participants;
  v_section   text;
  v_size      integer;
  v_questions jsonb;
begin
  select * into v_quiz
    from public.quizzes
   where id = p_quiz_id and deleted_at is null;
  if v_quiz.id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_FOUND');
  end if;

  v_student := public.my_roster_id_in_course(v_quiz.course_id);
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ENROLLED');
  end if;

  select cs.standings_visibility = 'live' or cs.standings_published_at is not null
    into v_visible
    from public.course_settings cs
   where cs.course_id = v_quiz.course_id;
  if not coalesce(v_visible, false) then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_PUBLISHED');
  end if;

  select s.* into v_session
    from public.sessions s
    join public.session_participants sp
      on sp.session_id = s.id and sp.student_id = v_student
   where s.quiz_id = p_quiz_id
     and s.deleted_at is null
     and s.state = 'ENDED'
   order by s.ended_at desc nulls last
   limit 1;
  if v_session.id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_SAT');
  end if;

  select * into v_part
    from public.session_participants
   where session_id = v_session.id and student_id = v_student;

  select name into v_section from public.sections where id = v_session.section_id;
  select count(*)::integer into v_size from public.session_participants where session_id = v_session.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'questionId',    sq.question_id,
           'index',         sq.order_index,
           'textMd',        sq.snapshot->>'textMd',
           'explanationMd', sq.snapshot->>'explanationMd',
           'voided',        sq.voided_at is not null,
           'options', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'optionId',  o->>'optionId',
                      'textMd',    o->>'textMd',
                      'isCorrect', coalesce(qo.is_correct, false)
                    ) order by (o->>'orderIndex')::integer), '[]'::jsonb)
               from jsonb_array_elements(sq.snapshot->'options') o
               left join public.question_options qo on qo.id = (o->>'optionId')::uuid
           ),
           'myOptionId', a.option_id,
           'myCorrect',  a.is_correct
         ) order by sq.order_index), '[]'::jsonb)
    into v_questions
    from public.session_questions sq
    left join public.answers a
      on a.session_id = sq.session_id
     and a.question_id = sq.question_id
     and a.student_id = v_student
   where sq.session_id = v_session.id
     and sq.started_at is not null;

  return jsonb_build_object(
    'ok',          true,
    'quizTitle',   v_quiz.title,
    'sectionName', v_section,
    'endedAt',     v_session.ended_at,
    'studentId',   v_student,
    'correct',     v_part.correct_count,
    'delivered',   public.session_delivered_count(v_session.id),
    'rank',        v_part.session_rank,
    'sectionSize', v_size,
    'questions',   v_questions
  );
end;
$$;

revoke all on function public.my_quiz_review(uuid) from public, anon;
grant execute on function public.my_quiz_review(uuid) to authenticated;
