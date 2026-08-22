-- ---------------------------------------------------------------------------
-- The leaderboard reports correct-of-delivered, not points.
--
-- Points are the ranking mechanism (§5.1: speed decay), and they remain exactly
-- that — the ordering below is unchanged. But a raw point total is not something
-- a student can check, reason about, or compare to their own sense of how they
-- did: 4180 is not a number anyone can hold. "4 / 5" is, and it is also the
-- quantity the marks are actually derived from (§6.3 is accuracy-based).
--
-- So the screens need the denominator, which the client cannot compute. It is
-- NOT the number of questions in the quiz:
--
--   * only DELIVERED questions count — the ones actually opened. A quiz ended
--     early must mark students out of what they were asked, which is the same
--     rule §6.3 uses for marks, and the reason `started_at is not null` is here.
--   * VOIDED questions count for nobody. §6.6's own student-facing wording is
--     "it scores nothing, and it does not count in the total either", so the
--     denominator has to shrink when a question is voided, not just the
--     numerator.
--
-- Mid-quiz the number therefore grows as the quiz proceeds, which is correct:
-- after three questions the board reads out of three.
-- ---------------------------------------------------------------------------

create or replace function public.session_delivered_count(p_session_id uuid)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::integer
    from public.session_questions sq
   where sq.session_id = p_session_id
     and sq.started_at is not null
     and sq.voided_at is null
$$;

revoke all on function public.session_delivered_count(uuid) from public;
grant execute on function public.session_delivered_count(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_leaderboard_top — same ranking, one more column.
--
-- The count is the same for every row, which is redundant on the wire and still
-- the right trade: the alternative is a second round trip per leaderboard
-- render, on a screen that appears between every question.
--
-- Dropped and recreated rather than replaced, because the return type changes.
-- ---------------------------------------------------------------------------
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
    select sp.display_name,
           sp.total_points,
           sp.correct_count,
           -- Ranking is unchanged: points first, exactly as §5.1 specifies.
           -- Only what the screen PRINTS is changing.
           coalesce(sp.session_rank,
                    rank() over (order by sp.total_points desc,
                                          sp.correct_count desc,
                                          sp.total_time_ms asc,
                                          sp.display_name asc))::integer as rnk
      from public.session_participants sp
     where sp.session_id = p_session_id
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

-- ---------------------------------------------------------------------------
-- get_own_session_standing — same, as one more key.
-- ---------------------------------------------------------------------------
create or replace function public.get_own_session_standing(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
  v_student   uuid := public.my_roster_id_in_course(v_course_id);
  v_rank      integer;
  v_total     integer;
  v_points    integer;
  v_correct   integer;
  v_delivered integer := public.session_delivered_count(p_session_id);
begin
  if v_student is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ENROLLED');
  end if;

  select count(*) into v_total
    from public.session_participants where session_id = p_session_id;

  select sp.session_rank, sp.total_points, sp.correct_count
    into v_rank, v_points, v_correct
    from public.session_participants sp
   where sp.session_id = p_session_id and sp.student_id = v_student;

  if v_rank is null then
    return jsonb_build_object('ok', true, 'rank', null, 'participants', v_total,
                              'totalPoints', coalesce(v_points, 0),
                              'correctCount', coalesce(v_correct, 0),
                              'deliveredCount', v_delivered,
                              'percentile', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'rank', v_rank,
    'participants', v_total,
    -- Still returned: the staff analytics grid reads it, and it is what the
    -- ranking is computed from. The student screens no longer print it.
    'totalPoints', v_points,
    'correctCount', v_correct,
    'deliveredCount', v_delivered,
    'percentile', case when v_total > 1
      then round(((v_total - v_rank)::numeric / (v_total - 1)) * 100, 1)
      else 100 end
  );
end;
$$;

grant execute on function public.get_own_session_standing(uuid) to authenticated;
