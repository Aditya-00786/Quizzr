-- ---------------------------------------------------------------------------
-- The question text goes to the projector; the options go to the phone.
--
-- Purpose: attendance. A shared join code was enough to sit the quiz from
-- anywhere, because the phone was given the whole question. Split across two
-- screens, a remote student receives four options and no question, and the room
-- has the one thing that makes them mean anything.
--
-- This has to be enforced HERE, not in the UI. Hiding the text in the client
-- would leave it in the RPC response, one devtools panel or one `curl` away —
-- and the person motivated to answer from their room is exactly the person who
-- would look. So `textMd` is withheld from students at the source.
--
-- Honest about the limit: this does not prevent remote answering, it removes the
-- cheap path. A friend can still photograph the projector. §6.4 takes the same
-- position on cross-section leakage — mitigate and detect rather than claim
-- prevention — and the same applies here.
--
-- Staff keep the text: the live panel needs it to run the quiz, and the
-- projector renders it. Staff cannot also be on the same course's roster (§3.2's
-- integrity constraint), so `v_student is null` is a reliable test for "not a
-- student here" rather than a coincidence.
-- ---------------------------------------------------------------------------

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
    -- The split. Students get null and read the question off the projector;
    -- staff get the text because they have to run the thing.
    'textMd', case when v_student is null then v_sq.snapshot ->> 'textMd' end,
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
