-- ---------------------------------------------------------------------------
-- join_session also returns what the quiz IS.
--
-- The student's header showed "Quizzr" and the join code. Both are wasted lines
-- once the quiz is running: the product name tells them nothing they do not know
-- from having opened it, and the join code is spent the moment they are in — it
-- is only ever typed once, and after that it is six characters of noise in the
-- one place a phone has no room to waste.
--
-- What belongs there is which course and which quiz, which is also what a
-- student needs when they later ask an instructor about a specific question.
--
-- Returned from join_session rather than added to v_session_public: the course
-- and the quiz cannot change for the life of a session, so this is a fact
-- established once at join, not state to be polled with the session row. It also
-- costs no extra round trip — join_session already resolves the course id in
-- order to find the roster row.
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

  insert into public.session_participants (session_id, student_id, display_name, late_join)
  values (v_session.id, v_roster.id, v_roster.display_name, v_session.state <> 'LOBBY')
  on conflict (session_id, student_id)
    do update set last_seen_at = now();

  -- Read after the enrolment checks above, so an outsider probing a join code
  -- learns nothing about what the quiz is called.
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
