-- ============================================================================
-- A suspended student's quiz does not count, and a grace period at Start.
--
-- 1. Suspension now means the quiz is not considered for that student. They
--    are left out of the session's ranking (rankSession, in the Edge
--    Functions), so they appear on no leaderboard, and the course standings
--    see the quiz as missed — exactly as if they had not been there: 0
--    correct, ranked below everyone who sat it, and subject to the course's
--    drop-lowest allowance like any missed quiz. Their answers are kept. An
--    instructor who reinstates them, during the quiz or after it, puts them
--    back in the ranking with every answer they gave before the suspension
--    (the reinstate_student Edge Function re-ranks the session).
--
--    Between a suspension and the next ranking, the live boards rank the rest
--    of the room among themselves, so nobody sees a gap where a name was.
--
--    The room's "answered n of N" counts only students who can still answer.
--
-- 2. The first focus_start_grace_ms after Start (10 s) do not count: a
--    student not yet in full screen when the quiz starts has that long to get
--    there. An absence that begins inside the grace is counted from its end,
--    so a student back before it ends has not left at all.
-- ============================================================================

insert into public.app_config (key, value)
values ('focus_start_grace_ms', '10000')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- The room's progress, counting only students who can still answer. Written
-- straight away (not debounced): it runs when a suspension or reinstatement
-- changes who is in the room, which is rare.
-- ---------------------------------------------------------------------------
create or replace function public.refresh_session_progress(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session      public.sessions;
  v_participants integer;
  v_answered     integer;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then
    return;
  end if;

  select count(*) into v_participants
    from public.session_participants
   where session_id = p_session_id and suspended_at is null;

  if v_session.state = 'QUESTION_ACTIVE' and v_session.current_question_id is not null then
    select count(*) into v_answered
      from public.answers a
      join public.session_participants sp
        on sp.session_id = a.session_id and sp.student_id = a.student_id
     where a.session_id = p_session_id
       and a.question_id = v_session.current_question_id
       and sp.suspended_at is null;

    insert into public.session_progress (session_id, answered_count, participants, updated_at)
    values (p_session_id, v_answered, v_participants, now())
    on conflict (session_id) do update
       set answered_count = excluded.answered_count,
           participants   = excluded.participants,
           updated_at     = excluded.updated_at;

    if v_answered >= v_participants and v_participants > 0 then
      update public.session_questions
         set close_requested_at = coalesce(close_requested_at, now())
       where session_id = p_session_id
         and question_id = v_session.current_question_id;
    end if;
  else
    update public.session_progress
       set participants = v_participants, updated_at = now()
     where session_id = p_session_id;
  end if;
end;
$$;

revoke all on function public.refresh_session_progress(uuid) from public, anon, authenticated;

-- The per-answer bookkeeping, unchanged while nobody is suspended (the cheap
-- path it was written to keep). With a suspension in the room, an answer
-- counts only from a student who can still answer.
create or replace function public.on_answer_inserted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_answered     integer;
  v_participants integer;
  v_suspended    integer;
begin
  update public.session_questions
     set answered_count = answered_count + 1
   where session_id = new.session_id
     and question_id = new.question_id
  returning answered_count into v_answered;

  select count(*) filter (where suspended_at is null),
         count(*) filter (where suspended_at is not null)
    into v_participants, v_suspended
    from public.session_participants
   where session_id = new.session_id;

  if v_suspended > 0 then
    select count(*) into v_answered
      from public.answers a
      join public.session_participants sp
        on sp.session_id = a.session_id and sp.student_id = a.student_id
     where a.session_id = new.session_id
       and a.question_id = new.question_id
       and sp.suspended_at is null;
  end if;

  -- §12 — progress is debounced to 1 Hz.
  insert into public.session_progress (session_id, answered_count, participants, updated_at)
  values (new.session_id, v_answered, v_participants, now())
  on conflict (session_id) do update
     set answered_count = excluded.answered_count,
         participants   = excluded.participants,
         updated_at     = excluded.updated_at
   where session_progress.updated_at < now() - interval '1 second';

  -- §4.3 all-answered close.
  if v_answered >= v_participants and v_participants > 0 then
    update public.session_questions
       set close_requested_at = coalesce(close_requested_at, now())
     where session_id = new.session_id
       and question_id = new.question_id;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- apply_focus_rules — as before, and the room's count follows a suspension.
-- ---------------------------------------------------------------------------
create or replace function public.apply_focus_rules(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_suspended integer;
begin
  update public.session_participants sp
     set suspended_at   = sp.away_since + make_interval(secs => q.focus_away_limit_ms / 1000.0),
         suspend_reason = 'AWAY_TOO_LONG'
    from public.sessions s
    join public.quizzes q on q.id = s.quiz_id
   where sp.session_id = p_session_id
     and s.id = p_session_id
     and q.focus_enforced
     and public.focus_rules_apply(s.state::text)
     and sp.suspended_at is null
     and sp.away_since is not null
     and now() > sp.away_since + make_interval(secs => q.focus_away_limit_ms / 1000.0);
  get diagnostics v_suspended = row_count;

  if v_suspended > 0 then
    perform public.refresh_session_progress(p_session_id);
  end if;
end;
$$;

revoke all on function public.apply_focus_rules(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- report_focus — with the grace period at Start.
--
-- A 'left' inside the grace starts the away clock at the grace's end, not
-- now; a return measured by the phone alone is cut to the part after it.
-- graceLeftMs tells the phone how long is left, so it can say so instead of
-- counting down an absence that is not yet counted.
-- ---------------------------------------------------------------------------
create or replace function public.report_focus(
  p_session_id uuid,
  p_event      text,
  p_seq        bigint,
  p_away_ms    integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session   public.sessions;
  v_quiz      public.quizzes;
  v_student   uuid;
  v_part      public.session_participants;
  v_active    boolean;
  v_grace_end timestamptz;
  v_away_ms   integer;
  v_counted   boolean := false;
  v_was_suspended boolean;
begin
  if p_event is null or p_event not in ('left', 'present') then
    return jsonb_build_object('ok', false, 'reason', 'ERR_BAD_EVENT');
  end if;

  select * into v_session from public.sessions where id = p_session_id and deleted_at is null;
  if v_session.id is null then
    return jsonb_build_object('ok', false, 'reason', 'ERR_NO_SESSION');
  end if;
  select * into v_quiz from public.quizzes where id = v_session.quiz_id;

  select id into v_student
    from public.roster
   where course_id = v_quiz.course_id
     and email = public.auth_email()
     and removed_at is null;
  if v_student is null then
    return jsonb_build_object('ok', false, 'reason', 'ERR_NOT_ENROLLED');
  end if;

  select * into v_part from public.session_participants
   where session_id = p_session_id and student_id = v_student;
  if v_part.session_id is null then
    return jsonb_build_object('ok', false, 'reason', 'ERR_NOT_JOINED');
  end if;

  v_active := v_quiz.focus_enforced and public.focus_rules_apply(v_session.state::text);
  v_grace_end := coalesce(v_session.started_at, now())
                 + make_interval(secs => coalesce(public.config_int('focus_start_grace_ms'), 0) / 1000.0);

  if v_active then
    perform public.apply_focus_rules(p_session_id);
    select * into v_part from public.session_participants
     where session_id = p_session_id and student_id = v_student;
  end if;

  v_was_suspended := v_part.suspended_at is not null;

  -- An out-of-order report (older than one already applied) changes nothing.
  if p_seq > v_part.focus_seq then
    if not v_active or v_part.suspended_at is not null then
      update public.session_participants
         set away_since = null, focus_seq = p_seq
       where session_id = p_session_id and student_id = v_student;

    elsif p_event = 'left' then
      update public.session_participants
         set away_since = coalesce(away_since, greatest(now(), v_grace_end)), focus_seq = p_seq
       where session_id = p_session_id and student_id = v_student;

    else -- present
      v_away_ms := case
        when v_part.away_since is not null
          then greatest(0, (extract(epoch from (now() - v_part.away_since)) * 1000)::integer)
        -- The 'left' never arrived: the phone's own measure, bounded, and none
        -- of it inside the grace.
        else least(greatest(coalesce(p_away_ms, 0), 0),
                   3600000,
                   greatest(0, (extract(epoch from (now() - v_grace_end)) * 1000)::integer))
      end;
      v_counted := v_away_ms >= 2000;

      update public.session_participants sp
         set away_since     = null,
             focus_seq      = p_seq,
             leave_count    = sp.leave_count + case when v_counted then 1 else 0 end,
             suspended_at   = case
                                when v_away_ms > v_quiz.focus_away_limit_ms then now()
                                when v_counted and sp.leave_count + 1 > v_quiz.focus_max_leaves then now()
                                else null
                              end,
             suspend_reason = case
                                when v_away_ms > v_quiz.focus_away_limit_ms then 'AWAY_TOO_LONG'
                                when v_counted and sp.leave_count + 1 > v_quiz.focus_max_leaves then 'LEFT_TOO_OFTEN'
                                else null
                              end
       where sp.session_id = p_session_id and sp.student_id = v_student;
    end if;

    select * into v_part from public.session_participants
     where session_id = p_session_id and student_id = v_student;

    -- Suspended by this report: the room's count drops them now.
    if v_part.suspended_at is not null and not v_was_suspended then
      perform public.refresh_session_progress(p_session_id);
    end if;
  end if;

  return jsonb_build_object(
    'ok',           true,
    'enforced',     v_quiz.focus_enforced,
    'active',       v_active,
    'suspended',    v_part.suspended_at is not null,
    'reason',       v_part.suspend_reason,
    'leaveCount',   v_part.leave_count,
    'maxLeaves',    v_quiz.focus_max_leaves,
    'awayLimitMs',  v_quiz.focus_away_limit_ms,
    'counted',      v_counted,
    -- How long the server has had the student away (negative while an absence
    -- inside the grace has not started counting), or null.
    'awayForMs',    case when v_part.away_since is null then null
                         else (extract(epoch from (now() - v_part.away_since)) * 1000)::bigint end,
    'graceLeftMs',  case when v_active
                         then greatest(0, (extract(epoch from (v_grace_end - now())) * 1000)::bigint)
                         else 0 end,
    'note',         v_quiz.student_note
  );
end;
$$;

revoke all on function public.report_focus(uuid, text, bigint, integer) from public, anon;
grant execute on function public.report_focus(uuid, text, bigint, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- reinstate_student — as before, and the room's count follows. The app calls
-- it through the reinstate_student Edge Function, which then re-ranks the
-- session so the student's answers count again.
-- ---------------------------------------------------------------------------
create or replace function public.reinstate_student(p_session_id uuid, p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
begin
  if v_course_id is null or not public.has_capability(v_course_id, 'run_sessions') then
    return jsonb_build_object('ok', false, 'reason', 'ERR_FORBIDDEN');
  end if;

  update public.session_participants
     set suspended_at = null, suspend_reason = null, leave_count = 0, away_since = null
   where session_id = p_session_id and student_id = p_student_id and suspended_at is not null;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'ERR_NOT_SUSPENDED');
  end if;

  perform public.refresh_session_progress(p_session_id);

  insert into public.audit_log (actor_id, actor_email, action, course_id, session_id, payload)
  values (auth.uid(), public.auth_email(), 'session.reinstate', v_course_id, p_session_id,
          jsonb_build_object('studentId', p_student_id));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.reinstate_student(uuid, uuid) from public, anon;
grant execute on function public.reinstate_student(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The live ranks: everyone not suspended, in the order rankSession last put
-- them, with anyone it has not ranked yet after them by points. Gap-free, so
-- a suspension between two rankings leaves no hole in the board.
-- ---------------------------------------------------------------------------
create or replace function public.session_live_ranks(p_session_id uuid)
returns table (student_id uuid, rnk integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select sp.student_id,
         rank() over (
           order by sp.session_rank asc nulls last,
                    (case when sp.session_rank is null then sp.total_points end) desc nulls last,
                    (case when sp.session_rank is null then sp.correct_count end) desc nulls last,
                    (case when sp.session_rank is null then sp.total_time_ms end) asc nulls last,
                    (case when sp.session_rank is null then sp.display_name end) asc nulls last
         )::integer
    from public.session_participants sp
   where sp.session_id = p_session_id
     and sp.suspended_at is null
$$;

revoke all on function public.session_live_ranks(uuid) from public, anon, authenticated;

drop function if exists public.get_leaderboard_top(uuid);

create or replace function public.get_leaderboard_top(p_session_id uuid)
returns table (
  rank            integer,
  display_name    text,
  total_points    integer,
  correct_count   integer,
  delivered_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
  v_delivered integer := public.session_delivered_count(p_session_id);
begin
  if public.my_roster_id_in_course(v_course_id) is null
     and not public.has_capability(v_course_id, 'view_analytics')
  then
    raise exception 'ERR_NOT_ENROLLED' using errcode = 'insufficient_privilege';
  end if;

  return query
  with ranked as (
    select sp.display_name, sp.total_points, sp.correct_count, r.rnk
      from public.session_live_ranks(p_session_id) r
      join public.session_participants sp
        on sp.session_id = p_session_id and sp.student_id = r.student_id
  ),
  cutoff as (
    select coalesce(max(r.rnk), 0) as tenth from ranked r where r.rnk <= 10
  )
  select r.rnk, r.display_name, r.total_points, r.correct_count, v_delivered
    from ranked r, cutoff c
   where r.rnk <= greatest(c.tenth, 10)
   order by r.rnk, r.display_name;
end;
$$;

grant execute on function public.get_leaderboard_top(uuid) to authenticated;

create or replace function public.get_own_session_standing(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
  v_student   uuid := public.my_roster_id_in_course(v_course_id);
  v_part      public.session_participants;
  v_rank      integer;
  v_total     integer;
  v_delivered integer := public.session_delivered_count(p_session_id);
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ENROLLED');
  end if;

  select count(*) into v_total
    from public.session_participants
   where session_id = p_session_id and suspended_at is null;

  select * into v_part
    from public.session_participants
   where session_id = p_session_id and student_id = v_student;

  -- Suspended: the quiz does not count for them, so they have no place in it.
  if v_part.suspended_at is not null then
    return jsonb_build_object('ok', true, 'suspended', true, 'rank', null,
                              'participants', v_total, 'totalPoints', 0, 'correctCount', 0,
                              'deliveredCount', v_delivered, 'percentile', null);
  end if;

  -- Ranked only once rankSession has run; until then, no place to report.
  if v_part.session_rank is not null then
    select r.rnk into v_rank from public.session_live_ranks(p_session_id) r
     where r.student_id = v_student;
  end if;

  if v_rank is null then
    return jsonb_build_object('ok', true, 'suspended', false, 'rank', null, 'participants', v_total,
                              'totalPoints', coalesce(v_part.total_points, 0),
                              'correctCount', coalesce(v_part.correct_count, 0),
                              'deliveredCount', v_delivered,
                              'percentile', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'suspended', false,
    'rank', v_rank,
    'participants', v_total,
    'totalPoints', v_part.total_points,
    'correctCount', v_part.correct_count,
    'deliveredCount', v_delivered,
    'percentile', case when v_total > 1
      then round(((v_total - v_rank)::numeric / (v_total - 1)) * 100, 1)
      else 100 end
  );
end;
$$;

grant execute on function public.get_own_session_standing(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The student's own record says when a quiz did not count because they were
-- suspended (my_course_history, my_quiz_review), and "of N" in a section
-- counts only those it counted for.
-- ---------------------------------------------------------------------------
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

  v_visible := v_settings.standings_visibility = 'live'
               or v_settings.standings_published_at is not null;

  select cum_correct, cum_points, standing, accuracy_only_rank, quizzes_eligible,
         quizzes_attended, quizzes_dropped, dropped_quiz_ids, mean_rank
    into v_standing
    from public.course_standings
   where course_id = p_course_id and student_id = v_student;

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
             sp.suspended_at is not null as suspended,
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
  select count(*)::integer into v_size
    from public.session_participants
   where session_id = v_session.id and suspended_at is null;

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
    'suspended',   v_part.suspended_at is not null,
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
