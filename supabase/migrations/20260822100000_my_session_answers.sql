-- ---------------------------------------------------------------------------
-- my_session_answers — a student reading back their OWN answers.
--
-- Why this is needed: the phone kept what it had submitted in component state
-- only, because §3.7 gives students no readable path to `answers` and §5.5 makes
-- the verdict a local comparison against reveal_payload.correctOptionIds. That
-- works until the page reloads. Then the memory is gone, and a student who
-- answered correctly is told "No answer recorded — this one counts as
-- unanswered" on the reveal. The mark is safe (scoring is server-side and
-- untouched) but the student is being shown something false about their own
-- work, on a screen they are told is authoritative enough to act on.
--
-- Persisting it in the browser would have been less code and the wrong fix: a
-- second source of truth for something the database already knows, still lost on
-- a different device, and able to drift from what was actually recorded.
--
-- What this does NOT widen:
--   * Own rows only. The caller is resolved to a roster row from their own JWT,
--     exactly as submit_answer does. There is no parameter naming a student.
--   * No correctness before scoring. is_correct and points_awarded are returned
--     only where scored_at is set, which happens when the question closes. So
--     this cannot tell a student whether they are right while the question is
--     still open — even though is_correct is already null then, because a
--     structural guarantee beats relying on a NULL staying NULL.
--   * option_id is returned unconditionally, and reveals nothing: it is the
--     option the caller themselves chose.
--   * No grant on the answers table. This function is the whole surface.
-- ---------------------------------------------------------------------------

create or replace function public.my_session_answers(p_session_id uuid)
returns table (
  question_id    uuid,
  option_id      uuid,
  is_correct     boolean,
  points_awarded integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_session   public.sessions;
  v_course_id uuid;
  v_student   uuid;
begin
  select * into v_session
    from public.sessions
   where id = p_session_id and deleted_at is null;

  -- No session, or none this caller can be placed in: return nothing rather
  -- than raising, so the client cannot distinguish the two.
  if v_session.id is null then
    return;
  end if;

  select q.course_id into v_course_id
    from public.quizzes q
   where q.id = v_session.quiz_id;

  select r.id into v_student
    from public.roster r
   where r.course_id = v_course_id
     and r.email = public.auth_email()
     and r.removed_at is null;

  if v_student is null then
    return;
  end if;

  return query
    select a.question_id,
           a.option_id,
           case when a.scored_at is not null then a.is_correct end,
           case when a.scored_at is not null then a.points_awarded end
      from public.answers a
     where a.session_id = p_session_id
       and a.student_id = v_student;
end;
$$;

revoke all on function public.my_session_answers(uuid) from public;
grant execute on function public.my_session_answers(uuid) to authenticated;
