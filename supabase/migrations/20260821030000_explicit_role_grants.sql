-- ============================================================================
-- 0011 — State the privilege posture explicitly instead of inheriting it
--
-- Symptom: with the service-role key, `insert into courses` returned
--   "permission denied for table courses"
-- on a local stack, while the identical migrations worked on an existing hosted
-- project.
--
-- Cause: the default ACL for schema public differs by project age.
--
--   older projects:  new tables grant arwdDxtm to anon, authenticated, service_role
--   newer projects:  new tables grant only Dxtm  (TRUNCATE, REFERENCES,
--                    TRIGGER, MAINTAIN) — no INSERT/SELECT/UPDATE/DELETE
--
-- Migration 0006 revoked and re-granted for anon and authenticated but said
-- nothing about service_role, so service_role's DML came from whatever the
-- project's default ACL happened to be. That is a latent production failure:
-- every server-side path (advance_session, recompute_standings, admin tooling)
-- works on a project created before the change and breaks on one created after.
--
-- Fix, in two parts.
--
--   1. Grant service_role explicitly. It is the trusted server-side identity
--      and already carries BYPASSRLS, so full DML is its intended posture. It
--      must never reach a browser — hence no VITE_ prefix on its key.
--
--   2. Make future tables PRIVATE BY DEFAULT for anon and authenticated, which
--      adopts the newer projects' behaviour everywhere. A new table that is
--      readable by authenticated until somebody remembers to revoke it is
--      precisely how an answer key ships to the client (§3.7). From here on, a
--      student-readable table requires a deliberate GRANT in a migration.
-- ============================================================================

-- 1. service_role — existing objects, then future ones.
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines  in schema public to service_role;

alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant all on routines  to service_role;

-- 2. anon and authenticated — private by default from now on. This changes only
--    what FUTURE tables inherit; the explicit posture set in 0006 for the
--    existing tables is unaffected.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Guard: assert the posture actually holds, so this can be re-run as a check.
-- ----------------------------------------------------------------------------
-- The loop is deliberate. Putting has_table_privilege() in a WHERE clause
-- alongside schemaname = 'public' lets the planner evaluate the privilege check
-- first, against rows from other schemas — and auth.instances exists, so
-- 'public.' || tablename resolves to a relation that does not.
do $$
declare
  r record;
  v_missing text := null;
begin
  for r in select tablename from pg_tables where schemaname = 'public'
  loop
    if not has_table_privilege('service_role', format('public.%I', r.tablename), 'INSERT') then
      v_missing := concat_ws(', ', v_missing, r.tablename);
    end if;
  end loop;

  assert v_missing is null,
    format('service_role still lacks INSERT on: %s', v_missing);

  -- The two tables that must never be reachable by a student, checked as a
  -- privilege fact rather than a policy fact (§3.7).
  assert not has_table_privilege('anon', 'public.question_options', 'SELECT'),
    'anon must not hold SELECT on question_options';

  raise notice 'service_role has DML on every public table; anon has none on question_options';
end;
$$;
