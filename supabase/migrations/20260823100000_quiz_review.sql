-- ============================================================================
-- my_quiz_review — a student's own breakdown of one quiz they sat (§8.5).
--
-- Every question their section was asked, in order, with its options, which
-- option is correct, the option the student chose and whether it was right,
-- and which questions were voided; then their correct count, the questions
-- that count, and their rank in the section.
--
-- Released on the same rule as the standing: under 'live' always, under
-- 'on_publish' once the instructor has published. And only for a session the
-- caller took part in that has ENDED, so a question still to be asked in
-- another section cannot be read here early.
--
-- Nothing about anyone else is returned beyond the size of the section.
-- ============================================================================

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

  -- Correctness comes from the bank version the session was dealt from, which
  -- is published and immutable, keyed by the option ids frozen in the snapshot.
  select coalesce(jsonb_agg(jsonb_build_object(
           'questionId', sq.question_id,
           'index',      sq.order_index,
           'textMd',     sq.snapshot->>'textMd',
           'voided',     sq.voided_at is not null,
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
    -- The student's own roster id: the phone shuffled options by it, and the
    -- breakdown letters them the same way so A is the A they saw.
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
