-- ============================================================================
-- 0020 — Phase 4: student history, standings visibility, section analytics
-- PRD §7.3, §7.4, §8.5, §9.5
-- ============================================================================

-- ----------------------------------------------------------------------------
-- my_course_history — §8.5.
--
-- "A student sees their own per-quiz results and standing, INCLUDING WHICH
-- QUIZZES WERE DROPPED AND WHY. If drop-lowest is applied silently, students
-- cannot check their own standing, and unexplained numbers are what generate
-- appeals."
--
-- So this returns the dropped quiz ids alongside the totals, and the per-quiz
-- rows the student actually sat. Own row only — enforced by reading
-- my_roster_id_in_course() rather than trusting a parameter.
-- ----------------------------------------------------------------------------
create or replace function public.my_course_history(p_course_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_student  uuid := public.my_roster_id_in_course(p_course_id);
  v_settings record;
  v_standing record;
  v_quizzes  jsonb;
  v_visible  boolean;
  v_snapshot jsonb;
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ENROLLED');
  end if;

  select per_quiz_marks_enabled, per_quiz_max_marks, cumulative_bonus_enabled,
         drop_lowest_n, cutoff_top_n, standings_visibility, standings_published_at
    into v_settings
    from public.course_settings where course_id = p_course_id;

  -- §7.4 — under 'live' the board is always visible; under 'on_publish' nothing
  -- is shown until a snapshot exists.
  v_visible := v_settings.standings_visibility = 'live'
               or v_settings.standings_published_at is not null;

  select cum_correct, cum_points, standing, accuracy_only_rank, quizzes_eligible,
         quizzes_attended, quizzes_dropped, dropped_quiz_ids, mean_rank
    into v_standing
    from public.course_standings
   where course_id = p_course_id and student_id = v_student;

  -- Per-quiz rows the student sat, with voided questions excluded from the
  -- denominator so the fraction matches the mark (§6.3).
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.scheduled_for), '[]'::jsonb)
    into v_quizzes
    from (
      select qz.id            as quiz_id,
             qz.title,
             qz.scheduled_for,
             qz.counts_toward_standings,
             sp.correct_count,
             sp.total_points,
             sp.session_rank,
             sp.session_marks,
             (select count(*) from public.session_questions sq
               where sq.session_id = s.id
                 and sq.started_at is not null
                 and sq.voided_at is null)      as questions_counted,
             (select count(*) from public.session_questions sq
               where sq.session_id = s.id
                 and sq.started_at is not null
                 and sq.voided_at is not null)  as questions_voided,
             (v_standing.dropped_quiz_ids @> array[qz.id]) as dropped
        from public.session_participants sp
        join public.sessions s on s.id = sp.session_id
        join public.quizzes qz on qz.id = s.quiz_id
       where sp.student_id = v_student
         and qz.course_id = p_course_id
         and qz.deleted_at is null
         and s.deleted_at is null
    ) q;

  -- Under 'on_publish' the student sees the SNAPSHOT, not the live figures, so a
  -- later void does not silently change what they already saw (§7.4).
  if v_settings.standings_visibility = 'on_publish' and v_visible then
    select payload into v_snapshot
      from public.standings_snapshots
     where course_id = p_course_id
     order by published_at desc limit 1;
  end if;

  return jsonb_build_object(
    'ok', true,
    'studentId', v_student,
    'standingsVisible', v_visible,
    'standingsVisibility', v_settings.standings_visibility,
    'publishedAt', v_settings.standings_published_at,
    'dropLowestN', v_settings.drop_lowest_n,
    'cutoffTopN', v_settings.cutoff_top_n,
    'perQuizMarksEnabled', v_settings.per_quiz_marks_enabled,
    'quizzes', v_quizzes,
    'standing', case when v_standing is null then null else jsonb_build_object(
      'cumCorrect', v_standing.cum_correct,
      'cumPoints', v_standing.cum_points,
      'standing', v_standing.standing,
      'accuracyOnlyRank', v_standing.accuracy_only_rank,
      'quizzesEligible', v_standing.quizzes_eligible,
      'quizzesAttended', v_standing.quizzes_attended,
      'quizzesDropped', v_standing.quizzes_dropped,
      'droppedQuizIds', v_standing.dropped_quiz_ids,
      'meanRank', v_standing.mean_rank
    ) end,
    'snapshot', v_snapshot
  );
end;
$$;

grant execute on function public.my_course_history(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- get_standings_board — §8.4, §7.4.
--
-- "Under both settings, students see their own standing and the top 10 by name
-- — never the full ranked list." Ties at rank 10 are included, because breaking
-- a tie arbitrarily is what looks unfair when marks are attached (§6.5).
--
-- Serving this by RPC is what lets course_standings stay own-row-only in RLS.
-- ----------------------------------------------------------------------------
create or replace function public.get_standings_board(p_course_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_is_student boolean := public.my_roster_id_in_course(p_course_id) is not null;
  v_is_staff   boolean := public.has_capability(p_course_id, 'view_analytics');
  v_visibility text;
  v_published  timestamptz;
  v_rows       jsonb;
  v_tenth      integer;
begin
  if not v_is_student and not v_is_staff then
    return jsonb_build_object('ok', false, 'error', 'ERR_FORBIDDEN');
  end if;

  select standings_visibility, standings_published_at
    into v_visibility, v_published
    from public.course_settings where course_id = p_course_id;

  -- A student sees nothing under 'on_publish' until a snapshot exists. Staff
  -- always see the live figures.
  if v_is_student and not v_is_staff
     and v_visibility = 'on_publish' and v_published is null then
    return jsonb_build_object('ok', true, 'visible', false, 'top', '[]'::jsonb);
  end if;

  -- Everyone tied with rank 10 is included.
  select max(standing) into v_tenth
    from public.course_standings
   where course_id = p_course_id and standing <= 10;

  select coalesce(jsonb_agg(jsonb_build_object(
           'standing', cs.standing,
           'displayName', r.display_name,
           'cumCorrect', cs.cum_correct,
           'cumPoints', cs.cum_points
         ) order by cs.standing, r.display_name), '[]'::jsonb)
    into v_rows
    from public.course_standings cs
    join public.roster r on r.id = cs.student_id
   where cs.course_id = p_course_id
     and cs.standing <= greatest(coalesce(v_tenth, 10), 10);

  return jsonb_build_object(
    'ok', true,
    'visible', true,
    'provisional', v_visibility = 'live',
    'publishedAt', v_published,
    'top', v_rows
  );
end;
$$;

grant execute on function public.get_standings_board(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- quiz_section_analytics — §7.3, the leak signal.
--
-- "Because the same bank version runs across sections at different times, the
-- quiz analytics show per-section accuracy side by side. A markedly higher
-- accuracy in a later-delivered section is the signal."
--
-- Ordered by delivery time so the comparison reads in the direction a leak would
-- travel: a later section scoring well above an earlier one is what to look at.
-- ----------------------------------------------------------------------------
create or replace function public.quiz_section_analytics(p_quiz_id uuid)
returns table (
  section_id      uuid,
  section_name    text,
  session_id      uuid,
  state           text,
  started_at      timestamptz,
  ended_at        timestamptz,
  roster_count    integer,
  participants    integer,
  questions_counted integer,
  correct_answers integer,
  possible_answers integer,
  accuracy_pct    numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.section_id,
         sec.name,
         s.id,
         s.state,
         s.started_at,
         s.ended_at,
         (select count(*)::integer from public.roster r
           where r.section_id = s.section_id and r.removed_at is null),
         (select count(*)::integer from public.session_participants sp
           where sp.session_id = s.id),
         (select count(*)::integer from public.session_questions sq
           where sq.session_id = s.id and sq.started_at is not null and sq.voided_at is null),
         (select count(*)::integer from public.answers a
            join public.session_questions sq
              on sq.session_id = a.session_id and sq.question_id = a.question_id
           where a.session_id = s.id and a.is_correct and sq.voided_at is null),
         -- The denominator a leak would move: participants × counted questions.
         ((select count(*) from public.session_participants sp where sp.session_id = s.id)
          * (select count(*) from public.session_questions sq
              where sq.session_id = s.id and sq.started_at is not null and sq.voided_at is null)
         )::integer,
         case when (select count(*) from public.session_participants sp where sp.session_id = s.id)
                   * (select count(*) from public.session_questions sq
                       where sq.session_id = s.id and sq.started_at is not null and sq.voided_at is null) = 0
              then null
              else round(
                (select count(*) from public.answers a
                   join public.session_questions sq
                     on sq.session_id = a.session_id and sq.question_id = a.question_id
                  where a.session_id = s.id and a.is_correct and sq.voided_at is null)::numeric
                / ((select count(*) from public.session_participants sp where sp.session_id = s.id)
                   * (select count(*) from public.session_questions sq
                       where sq.session_id = s.id and sq.started_at is not null and sq.voided_at is null))
                * 100, 1)
         end
    from public.sessions s
    join public.sections sec on sec.id = s.section_id
    join public.quizzes q on q.id = s.quiz_id
   where s.quiz_id = p_quiz_id
     and s.deleted_at is null
     and public.has_capability(q.course_id, 'view_analytics')
   order by s.started_at nulls last, sec.name
$$;

grant execute on function public.quiz_section_analytics(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Soft-deleted entities need to stay invisible to students. The existing
-- policies already filter deleted_at on sessions and quizzes; courses did not.
-- ----------------------------------------------------------------------------
do $$
begin
  assert (select count(*) from pg_policies
           where tablename = 'courses' and policyname = 'courses_student_read') = 1,
    'courses_student_read policy is missing';
  raise notice 'phase 4 RPCs ready';
end;
$$;
