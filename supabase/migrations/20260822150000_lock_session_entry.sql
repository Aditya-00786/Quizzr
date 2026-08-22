-- ---------------------------------------------------------------------------
-- Locking entry to a session.
--
-- The instructor can close a session to NEW students — the room is settled, the
-- quiz is under way, and nobody else should be walking in on a shared code.
--
-- The requirement that shapes the design: a student who had joined before the
-- lock must still get back in after a dropped connection. That distinction is
-- already recorded. session_participants holds a row per student who has joined,
-- so "was already in" is derivable and needs no new bookkeeping:
--
--   locked, and no participant row  -> refused, they are new
--   locked, and a participant row   -> admitted, this is a rejoin
--
-- Note what this deliberately is NOT:
--
--   * Not a session STATE. The state machine (§4.1) describes where the quiz
--     has got to; a lock is orthogonal to that — a session can be locked in
--     LOBBY, mid-question, or on the leaderboard, and locking must not disturb
--     what question is open. So it is a timestamp column and its own RPC, not a
--     transition.
--   * Not permanent. Unlocking is one call, because the reason to unlock is
--     usually a student standing at the desk.
--
-- Capability is run_sessions, the same one that opens questions and the
-- projector. Locking entry is part of running the session in the room, and a TA
-- running it alone needs to be able to do it — the alternative is a TA who can
-- start the quiz but not stop strangers joining it.
-- ---------------------------------------------------------------------------

alter table public.sessions
  add column if not exists entry_locked_at timestamptz,
  add column if not exists entry_locked_by uuid references auth.users(id);

comment on column public.sessions.entry_locked_at is
  'When entry was closed to new students. Null means open. Students with an '
  'existing session_participants row can still rejoin while locked.';

-- ---------------------------------------------------------------------------
-- set_session_entry_lock — the instructor control.
-- ---------------------------------------------------------------------------
create or replace function public.set_session_entry_lock(
  p_session_id uuid,
  p_locked     boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid;
  v_already   timestamptz;
begin
  select public.session_course_id(p_session_id) into v_course_id;

  if v_course_id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_SESSION');
  end if;

  if not public.has_capability(v_course_id, 'run_sessions') then
    return jsonb_build_object('ok', false, 'error', 'ERR_FORBIDDEN');
  end if;

  select entry_locked_at into v_already
    from public.sessions where id = p_session_id and deleted_at is null;

  -- Idempotent: two taps, or the panel and a second device, must not fight.
  -- Locking an already-locked session keeps the ORIGINAL timestamp, because
  -- that is the moment the room was closed and it is what the audit trail is
  -- about.
  update public.sessions
     set entry_locked_at = case
           when not p_locked then null
           when v_already is not null then v_already
           else now()
         end,
         entry_locked_by = case when p_locked then auth.uid() else null end,
         last_activity_at = now()
   where id = p_session_id and deleted_at is null;

  insert into public.audit_log (actor_id, actor_email, action, course_id, payload)
  values (auth.uid(), public.auth_email(),
          case when p_locked then 'session.entry_lock' else 'session.entry_unlock' end,
          v_course_id, jsonb_build_object('sessionId', p_session_id));

  return jsonb_build_object(
    'ok', true,
    'locked', p_locked,
    'lockedAt', case when p_locked then coalesce(v_already, now()) else null end
  );
end;
$$;

revoke all on function public.set_session_entry_lock(uuid, boolean) from public;
grant execute on function public.set_session_entry_lock(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The students' view carries the flag, so a phone in the lobby can say why it
-- is not letting anyone else in. A boolean, not the timestamp: who locked it and
-- exactly when is staff business.
-- ---------------------------------------------------------------------------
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
    as total_questions,
  -- Appended, not inserted: CREATE OR REPLACE VIEW may only add columns at the
  -- end. Putting it in its natural place would mean dropping the view, which
  -- takes its grants with it — not worth it for column order.
  (s.entry_locked_at is not null) as entry_locked
from public.sessions s
where s.deleted_at is null;

grant select on public.v_session_public to authenticated;

-- ---------------------------------------------------------------------------
-- join_session enforces it.
-- ---------------------------------------------------------------------------
create or replace function public.join_session(p_join_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session      public.sessions;
  v_roster       public.roster;
  v_course_id    uuid;
  v_section_name text;
  v_course_code  text;
  v_quiz_title   text;
  v_rejoining    boolean;
begin
  if not public.is_allowed_domain(public.auth_email()) then
    return jsonb_build_object('ok', false, 'error', 'ERR_DOMAIN', 'canRequestAccess', false);
  end if;

  select * into v_session
    from public.sessions
   where upper(join_code) = upper(btrim(p_join_code))
     and deleted_at is null;

  if v_session.id is null then
    return jsonb_build_object('ok', false, 'error', 'ERR_NO_SESSION', 'canRequestAccess', false);
  end if;

  select course_id into v_course_id from public.quizzes where id = v_session.quiz_id;

  select * into v_roster
    from public.roster
   where course_id = v_course_id
     and email = public.auth_email()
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

  -- The lock, and its one exemption. Checked AFTER enrolment and section, so a
  -- locked session still tells a student in the wrong room that they are in the
  -- wrong room — the lock is not a reason to stop diagnosing anything else.
  --
  -- Exempt: anyone already holding a participant row (a rejoin after a dropped
  -- connection, a dead battery, a browser reload), and anyone the instructor has
  -- explicitly approved through an access request. The second matters because
  -- approving a request IS the instructor letting someone in, and having their
  -- own decision silently blocked by their own lock would be indefensible.
  if v_session.entry_locked_at is not null then
    select exists (
      select 1 from public.session_participants sp
       where sp.session_id = v_session.id and sp.student_id = v_roster.id
    ) or exists (
      select 1 from public.access_requests ar
       where ar.course_id = v_course_id
         and lower(ar.requester_email) = lower(public.auth_email())
         and ar.status = 'approved'
    ) into v_rejoining;

    if not v_rejoining then
      return jsonb_build_object(
        'ok', false,
        'error', 'ERR_ENTRY_LOCKED',
        -- No request path: the instructor closed the room deliberately, and the
        -- remedy is to ask them, not to queue behind an automated rule.
        'canRequestAccess', false
      );
    end if;
  end if;

  insert into public.session_participants (session_id, student_id, display_name, late_join)
  values (v_session.id, v_roster.id, v_roster.display_name, v_session.state <> 'LOBBY')
  on conflict (session_id, student_id)
    do update set last_seen_at = now();

  select c.course_code into v_course_code from public.courses c where c.id = v_course_id;
  select q.title into v_quiz_title from public.quizzes q where q.id = v_session.quiz_id;

  return jsonb_build_object(
    'ok', true,
    'sessionId', v_session.id,
    'state', v_session.state,
    'studentId', v_roster.id,
    'displayName', v_roster.display_name,
    'courseCode', v_course_code,
    'quizTitle', v_quiz_title
  );
end;
$$;

grant execute on function public.join_session(text) to authenticated;
