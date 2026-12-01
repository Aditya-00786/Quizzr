-- ============================================================================
-- Focus rules: a student who leaves the quiz is suspended.
--
-- From the moment the quiz starts until it ends, a student is expected to stay
-- on the quiz page — and in full screen, wherever the device allows it (iPhones
-- do not let a web page go full screen, so there it means staying on the page).
-- The phone reports each time the student leaves and comes back. A student is
-- suspended when they are away longer than the quiz's limit, or leave more
-- often than it allows. A suspended student can answer nothing more until an
-- instructor reinstates them, and the quiz does not count for them unless they
-- are (20261201130000_suspension_voids_quiz.sql).
--
-- The server decides, not the phone: the rules are applied here, against the
-- server's own clock wherever it has heard the "left", so blocking the phone's
-- code does not lift a suspension. It is a deterrent, not proof — a second
-- device or a neighbour is beyond any web page — which is why every suspension
-- can be undone.
--
-- Leave counts are working state for one session and are cleared when it ends.
-- The suspension itself stays: it is why the quiz does not count for them.
--
-- Per quiz: focus_enforced (default on), focus_away_limit_ms (10 s),
-- focus_max_leaves (3). Plus an optional note to students, shown before the
-- quiz with the standard instructions.
-- ============================================================================

alter table public.quizzes
  add column if not exists focus_enforced      boolean not null default true,
  add column if not exists focus_away_limit_ms integer not null default 10000,
  add column if not exists focus_max_leaves    integer not null default 3,
  add column if not exists student_note        text;

alter table public.quizzes
  add constraint quizzes_focus_away_limit_check check (focus_away_limit_ms between 3000 and 120000),
  add constraint quizzes_focus_max_leaves_check check (focus_max_leaves between 1 and 20),
  add constraint quizzes_student_note_not_blank
    check (student_note is null or length(btrim(student_note)) > 0);

comment on column public.quizzes.focus_enforced is
  'Suspend a student who leaves the quiz (page hidden, focus lost, or full screen exited) '
  'for longer than focus_away_limit_ms, or more than focus_max_leaves times.';
comment on column public.quizzes.student_note is
  'Optional. Shown to students before the quiz, under the standard instructions.';

alter table public.session_participants
  add column if not exists leave_count    integer not null default 0,
  add column if not exists away_since     timestamptz,
  add column if not exists focus_seq      bigint not null default 0,
  add column if not exists suspended_at   timestamptz,
  add column if not exists suspend_reason text
    check (suspend_reason is null or suspend_reason in ('AWAY_TOO_LONG', 'LEFT_TOO_OFTEN'));

-- The states in which the rules apply: from Start to the end.
create or replace function public.focus_rules_apply(p_state text)
returns boolean
language sql
immutable
as $$
  select p_state in ('QUESTION_ACTIVE', 'SHOWING_STATS', 'TRANSITION_COUNTDOWN', 'LEADERBOARD', 'PAUSED')
$$;

-- ---------------------------------------------------------------------------
-- apply_focus_rules — suspends anyone in this session who has been away past
-- the limit and has not come back. Run before anything that depends on
-- whether a student is suspended (answering, promoting a selection, the
-- instructor's list), so a student who never returns is suspended on time.
-- ---------------------------------------------------------------------------
create or replace function public.apply_focus_rules(p_session_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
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
     and now() > sp.away_since + make_interval(secs => q.focus_away_limit_ms / 1000.0)
$$;

revoke all on function public.apply_focus_rules(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- report_focus — the phone's report, and its view of where it stands.
--
--   'left'     the student has just left (page hidden, focus lost, full
--              screen exited). Starts the away clock on the server.
--   'present'  the student is on the quiz page. Sent on return (with the
--              phone's own measure of the absence, used only if the 'left'
--              never arrived) and every few seconds while present, so a
--              return that was lost on the network cannot leave a student
--              who is plainly here marked away.
--
-- p_seq orders the reports from one phone: a 'left' that arrives after the
-- 'present' that followed it is ignored, rather than starting a clock on a
-- student who is back.
--
-- Absences under two seconds are not counted as leaves: a flicker of focus is
-- not a decision to leave.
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
  v_session  public.sessions;
  v_quiz     public.quizzes;
  v_student  uuid;
  v_part     public.session_participants;
  v_active   boolean;
  v_away_ms  integer;
  v_counted  boolean := false;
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

  if v_active then
    perform public.apply_focus_rules(p_session_id);
    select * into v_part from public.session_participants
     where session_id = p_session_id and student_id = v_student;
  end if;

  -- An out-of-order report (older than one already applied) changes nothing.
  if p_seq > v_part.focus_seq then
    if not v_active or v_part.suspended_at is not null then
      -- Nothing to enforce: just keep the clock from running on.
      update public.session_participants
         set away_since = null, focus_seq = p_seq
       where session_id = p_session_id and student_id = v_student;

    elsif p_event = 'left' then
      update public.session_participants
         set away_since = coalesce(away_since, now()), focus_seq = p_seq
       where session_id = p_session_id and student_id = v_student;

    else -- present
      v_away_ms := case
        when v_part.away_since is not null
          then (extract(epoch from (now() - v_part.away_since)) * 1000)::integer
        -- The 'left' never arrived: the phone's own measure, bounded.
        else least(greatest(coalesce(p_away_ms, 0), 0), 3600000)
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
    -- How long the server has had the student away, so the phone's countdown
    -- runs from the same moment as the server's — which may be a 'left' sent
    -- by the page before a reload, not this one.
    'awayForMs',    case when v_part.away_since is null then null
                         else (extract(epoch from (now() - v_part.away_since)) * 1000)::bigint end,
    'note',         v_quiz.student_note
  );
end;
$$;

revoke all on function public.report_focus(uuid, text, bigint, integer) from public, anon;
grant execute on function public.report_focus(uuid, text, bigint, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- The instructor's view: who is suspended, and why. Reinstating lifts the
-- suspension and starts the student's count afresh.
-- ---------------------------------------------------------------------------
create or replace function public.session_suspensions(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
begin
  if v_course_id is null or not public.has_capability(v_course_id, 'view_analytics') then
    return jsonb_build_object('ok', false, 'reason', 'ERR_FORBIDDEN');
  end if;

  perform public.apply_focus_rules(p_session_id);

  return jsonb_build_object(
    'ok', true,
    'awayLimitMs', (select q.focus_away_limit_ms from public.sessions s
                      join public.quizzes q on q.id = s.quiz_id where s.id = p_session_id),
    'maxLeaves',   (select q.focus_max_leaves from public.sessions s
                      join public.quizzes q on q.id = s.quiz_id where s.id = p_session_id),
    'suspended', coalesce((
      select jsonb_agg(jsonb_build_object(
               'studentId',   sp.student_id,
               'displayName', sp.display_name,
               'reason',      sp.suspend_reason,
               'suspendedAt', sp.suspended_at
             ) order by sp.suspended_at)
        from public.session_participants sp
       where sp.session_id = p_session_id and sp.suspended_at is not null
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.session_suspensions(uuid) from public, anon;
grant execute on function public.session_suspensions(uuid) to authenticated;

create or replace function public.reinstate_student(p_session_id uuid, p_student_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid := public.session_course_id(p_session_id);
  v_reason    text;
begin
  if v_course_id is null or not public.has_capability(v_course_id, 'run_sessions') then
    return jsonb_build_object('ok', false, 'reason', 'ERR_FORBIDDEN');
  end if;

  update public.session_participants
     set suspended_at = null, suspend_reason = null, leave_count = 0, away_since = null
   where session_id = p_session_id and student_id = p_student_id and suspended_at is not null
  returning suspend_reason into v_reason;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'ERR_NOT_SUSPENDED');
  end if;

  insert into public.audit_log (actor_id, actor_email, action, course_id, session_id, payload)
  values (auth.uid(), public.auth_email(), 'session.reinstate', v_course_id, p_session_id,
          jsonb_build_object('studentId', p_student_id));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.reinstate_student(uuid, uuid) from public, anon;
grant execute on function public.reinstate_student(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Leave counts are working state for one session: cleared when it ends.
-- ---------------------------------------------------------------------------
create or replace function public.clear_focus_counts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.session_participants
     set leave_count = 0, away_since = null
   where session_id = new.id;
  return null;
end;
$$;

create trigger sessions_clear_focus_counts
  after update of state on public.sessions
  for each row
  when (new.state::text in ('ENDED', 'ABANDONED') and old.state is distinct from new.state)
  execute function public.clear_focus_counts();

-- ---------------------------------------------------------------------------
-- A suspended student can answer nothing: submit_answer refuses them…
-- (unchanged otherwise from 20260820120600_student_rpcs.sql)
-- ---------------------------------------------------------------------------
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

  -- Suspended for leaving the quiz: nothing more is accepted until reinstated.
  perform public.apply_focus_rules(p_session_id);
  if exists (
    select 1 from public.session_participants
     where session_id = p_session_id and student_id = v_student and suspended_at is not null
  ) then
    return jsonb_build_object('accepted', false, 'reason', 'ERR_SUSPENDED');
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

-- …save_answer_draft does not keep their selection…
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

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and student_id = v_student
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_NOT_JOINED');
  end if;

  perform public.apply_focus_rules(p_session_id);
  if exists (
    select 1 from public.session_participants
     where session_id = p_session_id and student_id = v_student and suspended_at is not null
  ) then
    return jsonb_build_object('saved', false, 'reason', 'ERR_SUSPENDED');
  end if;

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

-- …and a selection still on a suspended student's phone is not submitted.
create or replace function public.promote_answer_drafts(p_session_id uuid, p_question_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_promoted integer;
begin
  perform public.apply_focus_rules(p_session_id);

  insert into public.answers
    (session_id, question_id, student_id, option_id, server_received_at, auto_submitted)
  select d.session_id, d.question_id, d.student_id, d.option_id, d.updated_at, true
    from public.answer_drafts d
    join public.session_participants sp
      on sp.session_id = d.session_id and sp.student_id = d.student_id
   where d.session_id = p_session_id
     and d.question_id = p_question_id
     and sp.suspended_at is null
  on conflict (session_id, question_id, student_id) do nothing;
  get diagnostics v_promoted = row_count;

  delete from public.answer_drafts
   where session_id = p_session_id and question_id = p_question_id;

  return v_promoted;
end;
$$;

revoke all on function public.promote_answer_drafts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.promote_answer_drafts(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- update_quiz_settings, now with the focus rules and the note. The signature
-- changes, so the old one is dropped rather than overloaded: PostgREST picks a
-- function by its named arguments, and two overloads with defaults would be
-- ambiguous. Locked once a section starts, like the rest of the settings.
-- ---------------------------------------------------------------------------
drop function if exists public.update_quiz_settings(uuid, text, integer, integer, integer);

create or replace function public.update_quiz_settings(
  p_quiz_id             uuid,
  p_title               text    default null,
  p_question_count      integer default null,
  p_time_limit_ms       integer default null,
  p_transition_ms       integer default null,
  p_focus_enforced      boolean default null,
  p_focus_away_limit_ms integer default null,
  p_focus_max_leaves    integer default null,
  p_student_note        text    default null,
  p_clear_student_note  boolean default false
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

  select count(*) into v_pool
    from public.questions qs
    join public.quizzes q on q.bank_version_id = qs.bank_version_id
   where q.id = p_quiz_id;

  v_count := coalesce(p_question_count, (select question_count from public.quizzes where id = p_quiz_id));
  if v_count > v_pool then
    return jsonb_build_object('ok', false, 'error', 'ERR_COUNT_EXCEEDS_POOL', 'poolSize', v_pool);
  end if;

  update public.quizzes
     set title               = coalesce(p_title, title),
         question_count      = coalesce(p_question_count, question_count),
         time_limit_ms       = coalesce(p_time_limit_ms, time_limit_ms),
         transition_ms       = coalesce(p_transition_ms, transition_ms),
         focus_enforced      = coalesce(p_focus_enforced, focus_enforced),
         focus_away_limit_ms = coalesce(p_focus_away_limit_ms, focus_away_limit_ms),
         focus_max_leaves    = coalesce(p_focus_max_leaves, focus_max_leaves),
         student_note        = case
                                 when p_clear_student_note then null
                                 else coalesce(nullif(btrim(p_student_note), ''), student_note)
                               end
   where id = p_quiz_id;

  select coalesce(array_agg(s.id), '{}') into v_stale
    from public.sessions s
   where s.quiz_id = p_quiz_id and s.deleted_at is null and s.started_at is null;

  insert into public.audit_log (actor_id, actor_email, action, course_id, payload)
  values (auth.uid(), public.auth_email(), 'quiz.settings_update', v_course_id,
          jsonb_build_object('quizId', p_quiz_id, 'questionCount', p_question_count,
                             'transitionMs', p_transition_ms,
                             'focusEnforced', p_focus_enforced,
                             'focusAwayLimitMs', p_focus_away_limit_ms,
                             'focusMaxLeaves', p_focus_max_leaves));

  return jsonb_build_object('ok', true, 'staleSessionIds', v_stale, 'poolSize', v_pool);
end;
$$;

revoke all on function public.update_quiz_settings(uuid, text, integer, integer, integer, boolean, integer, integer, text, boolean) from public;
grant execute on function public.update_quiz_settings(uuid, text, integer, integer, integer, boolean, integer, integer, text, boolean)
  to authenticated;
