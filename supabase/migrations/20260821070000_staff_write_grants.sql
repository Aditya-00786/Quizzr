-- ============================================================================
-- 0015 — Staff write privileges, and the course-creation bootstrap
-- PRD §3.1, §9.1
--
-- Symptom: an owner clicking "Create course" got
--   "permission denied for table courses"
--
-- Two separate defects.
--
-- 1. MISSING PRIVILEGES. Migration 0006 granted only SELECT on courses,
--    sections and quizzes to `authenticated`, while writing full RLS policies
--    for them. A policy does not confer a privilege — Postgres checks the GRANT
--    first and the policy second — so every staff write to those three tables
--    was denied before any policy was consulted.
--
-- 2. A BOOTSTRAP THAT CANNOT SUCCEED. courses_owner_write requires
--    has_capability(id, 'manage_course'), which reads course_members. A brand
--    new course has no members yet, so the WITH CHECK can never pass on INSERT.
--    Granting INSERT would not have fixed it.
--
--    Creating a course is therefore an RPC: it writes the course, its settings
--    and the creator's owner row in ONE transaction. That also removes the
--    three-non-transactional-writes problem the client had, where a failure
--    between steps left a course its own creator could not see.
--
-- Why the RLS harness missed both: it seeds with the service role, which
-- bypasses privileges and policies, and it asserts what students CANNOT do. It
-- never asserted that staff can. The positive-path tests added alongside this
-- migration close that gap.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The missing privileges. Policies already restrict these to members with
--    the right capability; without the GRANT they were unreachable entirely.
--    Note courses is deliberately absent: creation goes through create_course()
--    below, and update/delete still need an existing membership.
-- ---------------------------------------------------------------------------
grant insert, update, delete on public.sections to authenticated;
grant insert, update, delete on public.quizzes  to authenticated;
grant update, delete          on public.courses to authenticated;

-- ---------------------------------------------------------------------------
-- 2. create_course — the bootstrap, as one transaction.
--
-- SECURITY DEFINER because it must write a course_members row for a course that
-- does not exist yet, which no policy can authorise. The domain check is the
-- authorisation: any campus account may create a course, and becomes its owner.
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

grant execute on function public.create_course(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Guard: assert every table the admin UI writes to is actually writable by the
-- `authenticated` role. This is the check whose absence produced the bug — the
-- policies looked complete, so nobody looked at the grants.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_missing text := null;
begin
  for r in
    select * from (values
      ('sections',          'INSERT'),
      ('sections',          'UPDATE'),
      ('quizzes',           'INSERT'),
      ('quizzes',           'UPDATE'),
      ('courses',           'UPDATE'),
      ('course_settings',   'UPDATE'),
      ('course_members',    'INSERT'),
      ('course_members',    'DELETE'),
      ('roster',            'INSERT'),
      ('roster',            'UPDATE'),
      ('question_banks',    'INSERT'),
      ('bank_versions',     'INSERT'),
      ('bank_versions',     'UPDATE'),
      ('questions',         'INSERT'),
      ('questions',         'UPDATE'),
      ('questions',         'DELETE'),
      ('question_options',  'INSERT'),
      ('question_options',  'DELETE'),
      ('sessions',          'INSERT'),
      ('session_questions', 'INSERT'),
      ('access_requests',   'UPDATE')
    ) as t(tbl, priv)
  loop
    if not has_table_privilege('authenticated', format('public.%I', r.tbl), r.priv) then
      v_missing := concat_ws(', ', v_missing, format('%s.%s', r.tbl, r.priv));
    end if;
  end loop;

  assert v_missing is null,
    format('authenticated lacks privileges the admin UI needs: %s', v_missing);

  raise notice 'staff write privileges present on every table the admin UI touches';
end;
$$;
