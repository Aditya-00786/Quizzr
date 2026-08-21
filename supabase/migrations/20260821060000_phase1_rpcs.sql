-- ============================================================================
-- 0014 — Phase 1 support RPCs
-- PRD §3.1, §9.1, §9.3
-- ============================================================================

-- ----------------------------------------------------------------------------
-- my_capabilities — one round trip instead of twelve has_capability() calls.
-- The client renders affordances from this, but every write is still gated by
-- RLS: this decides what the UI OFFERS, never what the database ALLOWS.
-- ----------------------------------------------------------------------------
create or replace function public.my_capabilities(p_course_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct rc.capability), '{}')
    from public.course_members cm
    join public.role_capabilities rc on rc.role = cm.role
   where cm.course_id = p_course_id
     and (cm.user_id = auth.uid() or cm.email = public.auth_email())
$$;

grant execute on function public.my_capabilities(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- my_courses — the dashboard needs the courses a member can see plus their
-- role, and the pending-request badge count (§9.1). Done here so the dashboard
-- is one query rather than N+1 over courses.
-- ----------------------------------------------------------------------------
create or replace function public.my_courses()
returns table (
  course_id       uuid,
  course_code     text,
  course_name     text,
  role            text,
  section_count   integer,
  roster_count    integer,
  pending_requests integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id,
         c.course_code,
         c.course_name,
         cm.role,
         (select count(*)::integer from public.sections s
           where s.course_id = c.id and s.deleted_at is null),
         (select count(*)::integer from public.roster r
           where r.course_id = c.id and r.removed_at is null),
         -- Only surfaced to members who can actually act on them (§3.1).
         (select count(*)::integer from public.access_requests ar
           where ar.course_id = c.id
             and ar.status = 'pending'
             and exists (select 1 from public.role_capabilities rc
                          where rc.role = cm.role and rc.capability = 'approve_access'))
    from public.courses c
    join public.course_members cm on cm.course_id = c.id
   where c.deleted_at is null
     and (cm.user_id = auth.uid() or cm.email = public.auth_email())
   order by c.created_at desc
$$;

grant execute on function public.my_courses() to authenticated;

-- ----------------------------------------------------------------------------
-- session_preflight — §9.3: section roster non-empty, >= 1 question, and no
-- other live session for that section. Returned as data so the UI can explain
-- each failure rather than just disabling a button.
-- ----------------------------------------------------------------------------
create or replace function public.session_preflight(
  p_quiz_id    uuid,
  p_section_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id       uuid;
  v_bank_version_id uuid;
  v_roster_count    integer;
  v_question_count  integer;
  v_live_elsewhere  boolean;
begin
  select course_id, bank_version_id into v_course_id, v_bank_version_id
    from public.quizzes where id = p_quiz_id;

  if v_course_id is null then
    return jsonb_build_object('ok', false, 'problems', jsonb_build_array('ERR_NO_QUIZ'));
  end if;

  if not public.has_capability(v_course_id, 'run_sessions') then
    return jsonb_build_object('ok', false, 'problems', jsonb_build_array('ERR_FORBIDDEN'));
  end if;

  select count(*) into v_roster_count
    from public.roster
   where section_id = p_section_id and removed_at is null;

  select count(*) into v_question_count
    from public.questions where bank_version_id = v_bank_version_id;

  select exists (
    select 1 from public.sessions s
     where s.section_id = p_section_id
       and s.deleted_at is null
       and s.state not in ('ENDED', 'ABANDONED')
       and s.quiz_id <> p_quiz_id
  ) into v_live_elsewhere;

  return jsonb_build_object(
    'ok', v_roster_count > 0 and v_question_count > 0 and not v_live_elsewhere,
    'rosterCount', v_roster_count,
    'questionCount', v_question_count,
    'problems',
      (select coalesce(jsonb_agg(p), '[]'::jsonb) from (
         select 'ERR_EMPTY_ROSTER' as p where v_roster_count = 0
         union all
         select 'ERR_EMPTY_BANK' where v_question_count = 0
         union all
         select 'ERR_SECTION_ALREADY_LIVE' where v_live_elsewhere
       ) problems)
  );
end;
$$;

grant execute on function public.session_preflight(uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- my_access_request — a student polls their own request status and, on approval,
-- re-bootstraps into the live session with no re-scan and no re-login (§3.5.1).
-- RLS already limits access_requests to own rows; this exists so the client can
-- ask one question and get the join target back with it.
-- ----------------------------------------------------------------------------
create or replace function public.my_access_request(p_course_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when ar.id is null then jsonb_build_object('exists', false)
         else jsonb_build_object(
           'exists', true,
           'requestId', ar.id,
           'status', ar.status,
           'createdAt', ar.created_at,
           'declineReason', ar.decline_reason,
           'admitted', public.my_roster_id_in_course(p_course_id) is not null
         ) end
    from (select * from public.access_requests
           where course_id = p_course_id
             and requester_email = public.auth_email()
           order by created_at desc limit 1) ar
   right join (select 1) dummy on true
$$;

grant execute on function public.my_access_request(uuid) to authenticated;
