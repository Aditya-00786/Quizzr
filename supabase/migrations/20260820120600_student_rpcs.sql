-- ============================================================================
-- 0007 — Student-facing RPCs and the public session view
-- PRD §2.2 (hot/cold split), §3.5, §4.4, §5.1, §5.3, §8.4
--
-- Rule from §2.2: anything a student calls at scale is SQL; anything deciding
-- correctness, marks or state is TypeScript. Every function here is on the
-- student's path, so every function here is SQL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- §4.4 — clock synchronisation. The client samples this three times, keeps the
-- median offset, and renders countdowns against deadline_at - (now + offset),
-- so a phone with a badly wrong clock still shows a correct countdown.
-- ----------------------------------------------------------------------------
create or replace function public.get_server_time()
returns timestamptz
language sql
stable
as $$
  select now()
$$;

grant execute on function public.get_server_time() to authenticated;

-- ----------------------------------------------------------------------------
-- Sanitised session state for students. security_invoker keeps the sessions
-- policy in force, so a student still only ever sees their own section.
-- ----------------------------------------------------------------------------
create or replace view public.v_session_public
with (security_invoker = true)
as
select
  s.id,
  s.quiz_id,
  s.section_id,
  s.state,
  s.current_index,
  s.question_started_at,
  s.deadline_at,
  s.next_question_start_at,
  s.reveal_payload,
  s.started_at,
  s.ended_at,
  (select count(*) from public.session_questions sq where sq.session_id = s.id)
    as total_questions
from public.sessions s
where s.deleted_at is null;

grant select on public.v_session_public to authenticated;

-- ----------------------------------------------------------------------------
-- join_session — §8.1. Domain → roster → section, in that order, because the
-- three failures need three different screens: an outsider gets no request
-- path, an unrostered campus account gets one, and a wrong-room student gets
-- told which room is theirs.
-- ----------------------------------------------------------------------------
create or replace function public.join_session(p_join_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email     text := public.auth_email();
  v_session   public.sessions;
  v_course_id uuid;
  v_roster    public.roster;
  v_section_name text;
begin
  if not public.is_allowed_domain(v_email) then
    return jsonb_build_object('ok', false, 'error', 'ERR_DOMAIN', 'canRequestAccess', false);
  end if;

  select * into v_session
    from public.sessions
   where join_code = upper(btrim(p_join_code))
     and deleted_at is null;

  if v_session.id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_SESSION', 'canRequestAccess', false);
  end if;

  select course_id into v_course_id from public.quizzes where id = v_session.quiz_id;

  select * into v_roster
    from public.roster
   where course_id = v_course_id
     and email = v_email
     and removed_at is null;

  if v_roster.id is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'ERR_NOT_ENROLLED',
      'canRequestAccess', true,
      'courseId', v_course_id
    );
  end if;

  if v_roster.section_id <> v_session.section_id then
    select name into v_section_name from public.sections where id = v_roster.section_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'ERR_WRONG_SECTION',
      'canRequestAccess', false,
      'yourSection', v_section_name
    );
  end if;

  if v_session.state in ('ENDED', 'ABANDONED') then
    return jsonb_build_object('ok', false, 'error', 'ERR_SESSION_CLOSED', 'canRequestAccess', false);
  end if;

  insert into public.session_participants (session_id, student_id, display_name, late_join)
  values (v_session.id, v_roster.id, v_roster.display_name, v_session.state <> 'LOBBY')
  on conflict (session_id, student_id)
    do update set last_seen_at = now();

  return jsonb_build_object(
    'ok', true,
    'sessionId', v_session.id,
    'state', v_session.state,
    'studentId', v_roster.id,
    'displayName', v_roster.display_name
  );
end;
$$;

grant execute on function public.join_session(text) to authenticated;

-- ----------------------------------------------------------------------------
-- get_active_question — §5.1. Returns only in QUESTION_ACTIVE, and never
-- selects is_correct. Content comes from session_questions.snapshot, frozen at
-- delivery, so analytics stay truthful even if the bank is edited later.
--
-- Note what is absent: no shuffleSeed. §5.2 derives the order from
-- hash(student_id, question_id) on the client, and shipping a second seed would
-- be a second source of truth for the same ordering.
-- ----------------------------------------------------------------------------
create or replace function public.get_active_question(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.sessions;
  v_sq      public.session_questions;
  v_total   integer;
  v_student uuid;
begin
  select * into v_session from public.sessions
   where id = p_session_id and deleted_at is null;

  if v_session.id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_SESSION');
  end if;

  -- Staff read this too (the live panel), so allow either a participant of the
  -- session or a member with the run capability.
  v_student := public.my_roster_id_in_course(public.session_course_id(p_session_id));

  if v_student is null
     and not public.has_capability(public.session_course_id(p_session_id), 'run_sessions')
  then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ENROLLED');
  end if;

  if v_student is not null and not public.is_my_section(v_session.section_id) then
    return jsonb_build_object('ok', false, 'error', 'ERR_WRONG_SECTION');
  end if;

  if v_session.state <> 'QUESTION_ACTIVE' or v_session.current_question_id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_ACTIVE', 'state', v_session.state);
  end if;

  select * into v_sq from public.session_questions
   where session_id = p_session_id and question_id = v_session.current_question_id;

  select count(*) into v_total from public.session_questions where session_id = p_session_id;

  return jsonb_build_object(
    'ok', true,
    'questionId', v_sq.question_id,
    'index', v_sq.order_index,
    'total', v_total,
    'textMd', v_sq.snapshot ->> 'textMd',
    'options', v_sq.snapshot -> 'options',
    'basePoints', (v_sq.snapshot ->> 'basePoints')::integer,
    'timeLimitMs', (v_sq.snapshot ->> 'timeLimitMs')::integer,
    'questionStartedAt', v_session.question_started_at,
    'deadlineAt', v_session.deadline_at,
    'voided', v_sq.voided_at is not null
  );
end;
$$;

grant execute on function public.get_active_question(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- submit_answer — §5.3. THE hot path: up to 400 concurrent callers, one round
-- trip, first write wins via ON CONFLICT. An Edge Function here would add a hop
-- to the most latency-sensitive operation in the system for no benefit.
--
-- It returns { accepted, reason } and NEVER correctness. is_correct,
-- elapsed_ms and points_awarded are left NULL here and written only by
-- advance_session / recompute_standings (§11).
-- ----------------------------------------------------------------------------
create or replace function public.submit_answer(
  p_session_id  uuid,
  p_question_id uuid,
  p_option_id   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session   public.sessions;
  v_course_id uuid;
  v_student   uuid;
  v_grace_ms  integer := public.config_int('late_submit_grace_ms');
  v_inserted  boolean;
begin
  select * into v_session from public.sessions
   where id = p_session_id and deleted_at is null;

  if v_session.id is null then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_NO_SESSION');
  end if;

  -- 1. Caller → roster student, and their section must match the session's.
  select course_id into v_course_id from public.quizzes where id = v_session.quiz_id;
  select id into v_student
    from public.roster
   where course_id = v_course_id
     and email = public.auth_email()
     and removed_at is null;

  if v_student is null then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_NOT_ENROLLED');
  end if;

  if not exists (
    select 1 from public.roster
     where id = v_student and section_id = v_session.section_id
  ) then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_WRONG_SECTION');
  end if;

  -- 2. The question must be the live one.
  if v_session.state <> 'QUESTION_ACTIVE'
     or v_session.current_question_id is null
     or v_session.current_question_id <> p_question_id
  then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_NOT_ACTIVE');
  end if;

  -- 3. Lateness, measured against the server's own clock. A client-supplied
  --    timestamp is not accepted anywhere in this function.
  if now() > v_session.deadline_at + make_interval(secs => v_grace_ms / 1000.0) then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_LATE');
  end if;

  -- The option must belong to this question, or scoring would compare an
  -- option from elsewhere against this question's key.
  if not exists (
    select 1 from public.question_options
     where id = p_option_id and question_id = p_question_id
  ) then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_BAD_OPTION');
  end if;

  -- A student admitted mid-session may not have a participant row yet; create
  -- it so the all-answered trigger counts the room correctly (§4.3).
  insert into public.session_participants (session_id, student_id, display_name, late_join)
  select p_session_id, v_student, r.display_name, true
    from public.roster r where r.id = v_student
  on conflict (session_id, student_id) do update set last_seen_at = now();

  -- 4 & 5. First write wins; server_received_at is set here, not by the caller.
  insert into public.answers (session_id, question_id, student_id, option_id, server_received_at)
  values (p_session_id, p_question_id, v_student, p_option_id, now())
  on conflict (session_id, question_id, student_id) do nothing;

  v_inserted := found;

  -- 6. Accepted either way: a replay is not an error from the phone's point of
  --    view, and telling it apart from the first write would leak nothing useful
  --    but confuse the UI.
  return jsonb_build_object(
    'accepted', true,
    'reason', case when v_inserted then 'RECORDED' else 'ALREADY_RECORDED' end
  );
end;
$$;

grant execute on function public.submit_answer(uuid, uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- get_leaderboard_top — §8.4. Top 10 by display name, with every student tied
-- at rank 10 included. Everything else in session_participants stays own-row
-- only, enforced by RLS; this function is the single exception.
-- ----------------------------------------------------------------------------
create or replace function public.get_leaderboard_top(p_session_id uuid)
returns table (
  rank         integer,
  display_name text,
  total_points integer,
  correct_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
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
  select r.rnk, r.display_name, r.total_points, r.correct_count
    from ranked r, cutoff c
   where r.rnk <= greatest(c.tenth, 10)
   order by r.rnk, r.display_name;
end;
$$;

grant execute on function public.get_leaderboard_top(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- get_own_session_standing — the phone shows "own rank + percentile" (§4.1),
-- which is uncomputable from an own-row-only table. This is the smallest
-- addition that makes that screen possible without widening RLS.
-- ----------------------------------------------------------------------------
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
                              'percentile', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'rank', v_rank,
    'participants', v_total,
    'totalPoints', v_points,
    'correctCount', v_correct,
    'percentile', case when v_total > 1
      then round(((v_total - v_rank)::numeric / (v_total - 1)) * 100, 1)
      else 100 end
  );
end;
$$;

grant execute on function public.get_own_session_standing(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- request_access — §3.5.1. Nothing is queued until the student presses the
-- button, so this is only ever called deliberately.
--
-- Rate limits live here rather than in the client: one open request per course
-- (the partial unique index) and at most three per day across all courses.
-- ----------------------------------------------------------------------------
create or replace function public.request_access(
  p_join_code text,
  p_bits_id   text default null,
  p_note      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email     text := public.auth_email();
  v_course_id uuid;
  v_per_day   integer := public.config_int('access_requests_per_day');
  v_today     integer;
  v_request   public.access_requests;
begin
  -- The request path exists for campus accounts that failed a roster check,
  -- not for outsiders (§3.5.1).
  if not public.is_allowed_domain(v_email) then
    return jsonb_build_object('ok', false, 'error', 'ERR_DOMAIN');
  end if;

  select q.course_id into v_course_id
    from public.sessions s
    join public.quizzes q on q.id = s.quiz_id
   where s.join_code = upper(btrim(p_join_code))
     and s.deleted_at is null;

  if v_course_id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_SESSION');
  end if;

  if exists (
    select 1 from public.roster
     where course_id = v_course_id and email = v_email and removed_at is null
  ) then
    return jsonb_build_object('ok', false, 'error', 'ERR_ALREADY_ENROLLED');
  end if;

  -- A blocked requester cannot create a further request for that course
  -- (test 20).
  if exists (
    select 1 from public.access_requests
     where course_id = v_course_id and requester_email = v_email and status = 'blocked'
  ) then
    return jsonb_build_object('ok', false, 'error', 'ERR_BLOCKED');
  end if;

  select * into v_request
    from public.access_requests
   where course_id = v_course_id and requester_email = v_email and status = 'pending';

  if v_request.id is not null then
    return jsonb_build_object('ok', true, 'requestId', v_request.id,
                              'status', 'pending', 'alreadyOpen', true);
  end if;

  select count(*) into v_today
    from public.access_requests
   where requester_email = v_email
     and created_at > now() - interval '1 day';

  if v_today >= v_per_day then
    return jsonb_build_object('ok', false, 'error', 'ERR_RATE_LIMITED',
                              'perDay', v_per_day);
  end if;

  insert into public.access_requests (
    course_id, requester_email, requester_display_name, submitted_bits_id, note
  ) values (
    v_course_id, v_email, public.auth_display_name(),
    nullif(btrim(coalesce(p_bits_id, '')), ''),
    nullif(btrim(coalesce(p_note, '')), '')
  )
  returning * into v_request;

  return jsonb_build_object('ok', true, 'requestId', v_request.id, 'status', 'pending');
end;
$$;

grant execute on function public.request_access(text, text, text) to authenticated;
