-- ---------------------------------------------------------------------------
-- Who may create a course.
--
-- Reported: any student could sign in at /admin and create a course. True, and
-- the previous migration said so out loud — "the domain check is the
-- authorisation: any campus account may create a course, and becomes its owner."
-- That is not a cosmetic problem. Owning a course carries manage_course, so a
-- student could stand up a course, add a roster, run sessions and publish
-- standings inside it.
--
-- The gap is in the PRD, not just the code. §3.1's role model is entirely
-- COURSE-level — owner, co-instructor, TA, all scoped to a course that already
-- exists — and it never says who may bring the first one into being. Every
-- capability is derived from course_members, so before any course exists there
-- is nothing to derive from. I filled that hole with the domain check, which is
-- the weakest possible answer: it authorises all ~4000 campus accounts.
--
-- This adds the missing platform-level fact as an explicit allowlist. Rejected
-- alternatives:
--
--   * Infer staff from the email shape. Student addresses really are regular
--     (f/h/b + 8 digits, §3.4), so it would mostly work — and "mostly" is the
--     problem. A PhD student who TAs, a visiting instructor, a format change in
--     2027, and the boundary quietly moves. An authorisation rule that is a
--     side effect of a naming convention is one nobody can audit.
--   * Let existing staff add other staff. Convenient, and an escalation path:
--     one compromised instructor account mints more. Adding a course creator is
--     rare and deliberate, so it can cost a SQL statement.
--
-- So: no policy grants INSERT on this table to anyone. It is operator-only,
-- through the service role or psql, and every read of it is by email.
-- ---------------------------------------------------------------------------

create table if not exists public.platform_staff (
  email      text primary key,
  note       text,
  added_at   timestamptz not null default now(),
  added_by   text
);

comment on table public.platform_staff is
  'Emails permitted to CREATE courses. Platform-level, unlike course_members, '
  'which is per-course. Operator-managed: no RLS policy allows insert, so it '
  'can only be changed with the service role or psql.';

alter table public.platform_staff enable row level security;

-- Readable by nobody through the API. The client never needs the list — only
-- the yes/no about itself, which may_create_courses() answers.
revoke all on public.platform_staff from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Grandfather the current owners.
--
-- Without this, applying this migration takes course creation away from the
-- people already running courses, including on the hosted project. Note the
-- consequence: if anyone exploited the old rule, they are carried over too.
-- After applying, review it:
--
--   select p.email, (c.email is not null) as owns_a_course
--   from public.platform_staff p
--   left join public.course_members c
--     on c.email = p.email and c.role = 'owner'
--   order by 2, 1;
--
-- and delete anyone who should not be there.
-- ---------------------------------------------------------------------------
insert into public.platform_staff (email, note, added_by)
select distinct lower(cm.email), 'grandfathered: owner at migration time', 'migration'
from public.course_members cm
where cm.role = 'owner'
on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- may_create_courses() — the yes/no, for the caller only.
--
-- Deliberately says nothing about anyone else: it takes no argument, so it
-- cannot be used to enumerate staff.
-- ---------------------------------------------------------------------------
create or replace function public.may_create_courses()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.platform_staff ps
    where ps.email = lower(public.auth_email())
  );
$$;

revoke all on function public.may_create_courses() from public;
grant execute on function public.may_create_courses() to authenticated;

-- ---------------------------------------------------------------------------
-- create_course — same function, now with the check it was missing.
-- ---------------------------------------------------------------------------
create or replace function public.create_course(
  p_course_code text,
  p_course_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_email     text := public.auth_email();
  v_course_id uuid;
begin
  if not public.is_allowed_domain(v_email) then
    return jsonb_build_object('ok', false, 'error', 'ERR_DOMAIN');
  end if;

  -- The check that was missing. Note it is here and not only in the UI: the RPC
  -- is callable directly with any student's token, so hiding the button would
  -- have changed nothing.
  if not public.may_create_courses() then
    return jsonb_build_object('ok', false, 'error', 'ERR_NOT_PLATFORM_STAFF');
  end if;

  if coalesce(btrim(p_course_code), '') = '' or coalesce(btrim(p_course_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'ERR_MISSING_FIELDS');
  end if;

  insert into public.courses (course_code, course_name)
  values (btrim(p_course_code), btrim(p_course_name))
  returning id into v_course_id;

  insert into public.course_settings (course_id) values (v_course_id);

  -- The creator is the owner. If this row failed to appear, the course would be
  -- invisible to the person who just made it, which is why all three writes
  -- share one transaction.
  insert into public.course_members (course_id, user_id, email, role, added_by)
  values (v_course_id, auth.uid(), v_email, 'owner', auth.uid());

  insert into public.audit_log (actor_id, actor_email, action, course_id, payload)
  values (auth.uid(), v_email, 'course.create', v_course_id,
          jsonb_build_object('courseCode', btrim(p_course_code),
                             'courseName', btrim(p_course_name)));

  return jsonb_build_object('ok', true, 'courseId', v_course_id);
exception
  -- A staff member whose email is on some other course's roster is fine; the
  -- §3.2 constraint is per course, and this is a brand new one. Any other
  -- constraint failure is surfaced rather than swallowed.
  when others then
    return jsonb_build_object('ok', false, 'error', 'ERR_CREATE_FAILED', 'detail', sqlerrm);
end;
$$;

revoke all on function public.create_course(text, text) from public;
grant execute on function public.create_course(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- grant_course_creation / revoke_course_creation — the operator's front door.
--
-- Service-role only. These exist so the operation is one auditable call with a
-- reason attached, rather than an ad-hoc INSERT that leaves no trace of why.
-- ---------------------------------------------------------------------------
create or replace function public.grant_course_creation(p_email text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  if not public.is_allowed_domain(v_email) then
    return jsonb_build_object('ok', false, 'error', 'ERR_DOMAIN');
  end if;

  insert into public.platform_staff (email, note, added_by)
  values (v_email, p_note, coalesce(public.auth_email(), 'service_role'))
  on conflict (email) do update set note = coalesce(excluded.note, platform_staff.note);

  insert into public.audit_log (actor_id, actor_email, action, payload)
  values (auth.uid(), coalesce(public.auth_email(), 'service_role'),
          'platform_staff.grant', jsonb_build_object('email', v_email, 'note', p_note));

  return jsonb_build_object('ok', true, 'email', v_email);
end;
$$;

create or replace function public.revoke_course_creation(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  delete from public.platform_staff where email = v_email;

  insert into public.audit_log (actor_id, actor_email, action, payload)
  values (auth.uid(), coalesce(public.auth_email(), 'service_role'),
          'platform_staff.revoke', jsonb_build_object('email', v_email));

  -- Existing courses are untouched. Course creation and course ownership are
  -- different powers, and taking the first away must not orphan a running
  -- course by silently removing the second.
  return jsonb_build_object('ok', true, 'email', v_email);
end;
$$;

revoke all on function public.grant_course_creation(text, text) from public, anon, authenticated;
revoke all on function public.revoke_course_creation(text) from public, anon, authenticated;
grant execute on function public.grant_course_creation(text, text) to service_role;
grant execute on function public.revoke_course_creation(text) to service_role;
