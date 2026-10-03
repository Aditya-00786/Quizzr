-- ============================================================================
-- The student's dashboard, and finding a quiz they were in.
--
-- Two read-only RPCs, both scoped to the caller's own roster rows by email, in
-- keeping with the rule that a student never selects from a table directly.
-- Staff can read whole rosters through their own policies, so a client-side
-- query would have to remember to filter by email; doing it here means it
-- cannot be forgotten.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- my_enrolments — the courses the caller is on, and their section in each.
-- ----------------------------------------------------------------------------
create or replace function public.my_enrolments()
returns table (
  course_id    uuid,
  course_code  text,
  course_name  text,
  section_name text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, c.course_code, c.course_name, s.name
    from public.roster r
    join public.courses c  on c.id = r.course_id and c.deleted_at is null
    join public.sections s on s.id = r.section_id and s.deleted_at is null
   where r.email = public.auth_email()
     and r.removed_at is null
   order by c.course_code
$$;

revoke all on function public.my_enrolments() from public, anon;
grant execute on function public.my_enrolments() to authenticated;

-- ----------------------------------------------------------------------------
-- my_resumable_session — the most recent session the caller joined that is
-- still going (anything but ENDED or ABANDONED), so the join page can offer to
-- take them back after a dropped connection or a fresh sign-in. join_session
-- already lets an existing participant back in past an entry lock, so the
-- code is all the client needs to rejoin.
-- ----------------------------------------------------------------------------
create or replace function public.my_resumable_session()
returns table (
  session_id   uuid,
  join_code    text,
  state        text,
  quiz_title   text,
  course_code  text,
  course_name  text,
  section_name text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select se.id, se.join_code, se.state::text, q.title, c.course_code, c.course_name, sec.name
    from public.session_participants sp
    join public.roster r     on r.id = sp.student_id
    join public.sessions se  on se.id = sp.session_id
    join public.quizzes q    on q.id = se.quiz_id
    join public.courses c    on c.id = q.course_id
    join public.sections sec on sec.id = se.section_id
   where r.email = public.auth_email()
     and r.removed_at is null
     and se.deleted_at is null
     and q.deleted_at is null
     and c.deleted_at is null
     and se.state not in ('ENDED', 'ABANDONED')
   order by sp.joined_at desc
   limit 1
$$;

revoke all on function public.my_resumable_session() from public, anon;
grant execute on function public.my_resumable_session() to authenticated;
