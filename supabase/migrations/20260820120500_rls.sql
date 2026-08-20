-- ============================================================================
-- 0006 — Row Level Security (normative: PRD §3.7)
--
-- Two things to understand before editing this file:
--
-- 1. COLUMN HIDING IS STRUCTURAL, NOT POLICY-BASED. Postgres RLS is row-level
--    and cannot hide is_correct from a readable row. So is_correct lives on
--    question_options, which no student-facing policy ever admits, and question
--    content reaches students only through get_active_question(), which does
--    not select it. Any change that puts a correct-option id on a
--    student-readable row leaks the answer key to anyone with the network tab
--    open.
--
-- 2. STUDENTS AND STAFF SHARE THE `authenticated` ROLE, so "students hold no
--    grants" cannot be expressed as a GRANT — it is expressed as a policy whose
--    USING clause requires has_capability(). Under a student JWT those tables
--    return zero rows, which is what §3.7's acceptance criterion asks for.
--
-- Default posture: revoke everything, then grant back deliberately.
-- ============================================================================

revoke all on all tables in schema public from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Identity helpers used by the policies. All SECURITY DEFINER so a policy on
-- table A can consult table B without dragging B's own policies (and privilege
-- requirements) into the evaluation.
-- ----------------------------------------------------------------------------
create or replace function public.is_my_student_id(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.roster r
     where r.id = p_student_id
       and r.email = public.auth_email()
  )
$$;

create or replace function public.my_roster_id_in_course(p_course_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select r.id
    from public.roster r
   where r.course_id = p_course_id
     and r.email = public.auth_email()
     and r.removed_at is null
$$;

create or replace function public.is_my_section(p_section_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.roster r
     where r.section_id = p_section_id
       and r.email = public.auth_email()
       and r.removed_at is null
  )
$$;

create or replace function public.is_enrolled_in_course(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.my_roster_id_in_course(p_course_id) is not null
$$;

-- Course of a session, for policies that need it without a join.
create or replace function public.session_course_id(p_session_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select q.course_id
    from public.sessions s
    join public.quizzes q on q.id = s.quiz_id
   where s.id = p_session_id
$$;

-- ============================================================================
-- Enable RLS everywhere. A table without RLS is a table with no policy at all.
-- ============================================================================
alter table public.app_config              enable row level security;
alter table public.role_capabilities       enable row level security;
alter table public.courses                 enable row level security;
alter table public.course_settings         enable row level security;
alter table public.course_members          enable row level security;
alter table public.sections                enable row level security;
alter table public.roster                  enable row level security;
alter table public.roster_section_history  enable row level security;
alter table public.access_requests         enable row level security;
alter table public.audit_log               enable row level security;
alter table public.question_banks          enable row level security;
alter table public.bank_versions           enable row level security;
alter table public.questions               enable row level security;
alter table public.question_options        enable row level security;
alter table public.bank_access_log          enable row level security;
alter table public.quizzes                 enable row level security;
alter table public.sessions                enable row level security;
alter table public.session_questions       enable row level security;
alter table public.session_participants    enable row level security;
alter table public.answers                 enable row level security;
alter table public.session_progress        enable row level security;
alter table public.course_standings        enable row level security;
alter table public.standings_snapshots     enable row level security;

-- ============================================================================
-- app_config, role_capabilities — reachable only through SECURITY DEFINER
-- accessors. No grants, no policies, deliberately.
-- ============================================================================

-- ============================================================================
-- courses / sections / quizzes — staff by capability; students read only the
-- course they are enrolled in and only their own section (§3.7).
-- ============================================================================
grant select on public.courses, public.sections, public.quizzes to authenticated;

create policy courses_staff_read on public.courses
  for select to authenticated
  using (public.has_capability(id, 'view_analytics'));

create policy courses_student_read on public.courses
  for select to authenticated
  using (deleted_at is null and public.is_enrolled_in_course(id));

create policy courses_owner_write on public.courses
  for all to authenticated
  using (public.has_capability(id, 'manage_course'))
  with check (public.has_capability(id, 'manage_course'));

create policy sections_staff_read on public.sections
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy sections_student_read on public.sections
  for select to authenticated
  using (public.is_my_section(id));

create policy sections_staff_write on public.sections
  for all to authenticated
  using (public.has_capability(course_id, 'manage_course'))
  with check (public.has_capability(course_id, 'manage_course'));

create policy quizzes_staff_read on public.quizzes
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy quizzes_student_read on public.quizzes
  for select to authenticated
  using (deleted_at is null and public.is_enrolled_in_course(course_id));

create policy quizzes_staff_write on public.quizzes
  for all to authenticated
  using (public.has_capability(course_id, 'manage_course'))
  with check (public.has_capability(course_id, 'manage_course'));

-- ============================================================================
-- course_settings, course_members — staff only (§3.7).
-- ============================================================================
grant select, insert, update, delete on public.course_settings, public.course_members
  to authenticated;

create policy course_settings_staff_read on public.course_settings
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy course_settings_staff_write on public.course_settings
  for all to authenticated
  using (public.has_capability(course_id, 'manage_course'))
  with check (public.has_capability(course_id, 'manage_course'));

create policy course_members_owner_read on public.course_members
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy course_members_owner_write on public.course_members
  for all to authenticated
  using (public.has_capability(course_id, 'manage_members'))
  with check (public.has_capability(course_id, 'manage_members'));

-- ============================================================================
-- roster — students SELECT their own row only. This is what keeps the
-- suggested-match list off the client entirely: name matching runs inside the
-- approval Edge Function, never in the browser (§3.7).
-- ============================================================================
grant select on public.roster to authenticated;
grant insert, update, delete on public.roster to authenticated;

create policy roster_own_row on public.roster
  for select to authenticated
  using (email = public.auth_email());

create policy roster_staff_read on public.roster
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy roster_staff_write on public.roster
  for all to authenticated
  using (public.has_capability(course_id, 'manage_roster'))
  with check (public.has_capability(course_id, 'manage_roster'));

grant select on public.roster_section_history to authenticated;
create policy roster_history_staff_read on public.roster_section_history
  for select to authenticated
  using (exists (
    select 1 from public.roster r
     where r.id = roster_id
       and public.has_capability(r.course_id, 'view_analytics')
  ));

-- ============================================================================
-- access_requests — INSERT own + SELECT own for students; NO student UPDATE, so
-- status cannot be self-approved (test 7). Staff read and resolve per
-- has_capability('approve_access'), which excludes TAs (test 17).
-- ============================================================================
grant select, insert on public.access_requests to authenticated;
grant update on public.access_requests to authenticated;

create policy access_requests_insert_own on public.access_requests
  for insert to authenticated
  with check (
    requester_email = public.auth_email()
    and public.auth_is_campus_account()
    and status = 'pending'
  );

create policy access_requests_select_own on public.access_requests
  for select to authenticated
  using (requester_email = public.auth_email());

create policy access_requests_staff_read on public.access_requests
  for select to authenticated
  using (public.has_capability(course_id, 'approve_access'));

create policy access_requests_staff_update on public.access_requests
  for update to authenticated
  using (public.has_capability(course_id, 'approve_access'))
  with check (public.has_capability(course_id, 'approve_access'));

-- ============================================================================
-- question_banks / bank_versions / questions / question_options
--
-- No student-facing policy exists on any of these four tables. Under a student
-- JWT every select returns zero rows (tests 1 and 2). Students receive question
-- text exclusively from get_active_question().
-- ============================================================================
grant select, insert, update, delete
  on public.question_banks, public.bank_versions, public.questions, public.question_options
  to authenticated;
grant select, insert, update on public.bank_access_log to authenticated;

create policy banks_staff_all on public.question_banks
  for all to authenticated
  using (public.has_capability(course_id, 'author_banks'))
  with check (public.has_capability(course_id, 'author_banks'));

create policy bank_versions_staff_all on public.bank_versions
  for all to authenticated
  using (exists (
    select 1 from public.question_banks b
     where b.id = bank_id and public.has_capability(b.course_id, 'author_banks')
  ))
  with check (exists (
    select 1 from public.question_banks b
     where b.id = bank_id and public.has_capability(b.course_id, 'author_banks')
  ));

create policy questions_staff_all on public.questions
  for all to authenticated
  using (exists (
    select 1
      from public.bank_versions v
      join public.question_banks b on b.id = v.bank_id
     where v.id = bank_version_id
       and public.has_capability(b.course_id, 'author_banks')
  ))
  with check (exists (
    select 1
      from public.bank_versions v
      join public.question_banks b on b.id = v.bank_id
     where v.id = bank_version_id
       and public.has_capability(b.course_id, 'author_banks')
  ));

create policy question_options_staff_all on public.question_options
  for all to authenticated
  using (exists (
    select 1
      from public.questions q
      join public.bank_versions v on v.id = q.bank_version_id
      join public.question_banks b on b.id = v.bank_id
     where q.id = question_id
       and public.has_capability(b.course_id, 'author_banks')
  ))
  with check (exists (
    select 1
      from public.questions q
      join public.bank_versions v on v.id = q.bank_version_id
      join public.question_banks b on b.id = v.bank_id
     where q.id = question_id
       and public.has_capability(b.course_id, 'author_banks')
  ));

create policy bank_access_log_staff_read on public.bank_access_log
  for select to authenticated
  using (exists (
    select 1 from public.question_banks b
     where b.id = bank_id and public.has_capability(b.course_id, 'author_banks')
  ));

-- ============================================================================
-- sessions — students SELECT their own section's deliveries only. Realtime
-- evaluates RLS against this base table, so the policy has to live here and not
-- only on a view; nothing confidential may be added to the row.
-- ============================================================================
grant select on public.sessions to authenticated;
grant insert, update, delete on public.sessions to authenticated;

create policy sessions_student_read on public.sessions
  for select to authenticated
  using (deleted_at is null and public.is_my_section(section_id));

create policy sessions_staff_read on public.sessions
  for select to authenticated
  using (public.has_capability(public.session_course_id(id), 'view_analytics'));

-- Staff may create and schedule sessions, but STATE is not writable here:
-- advance_session (service role) is the only transition authority (§4.3).
create policy sessions_staff_write on public.sessions
  for all to authenticated
  using (public.has_capability(public.session_course_id(id), 'manage_course'))
  with check (public.has_capability(
    (select course_id from public.quizzes where id = quiz_id), 'manage_course'));

-- ============================================================================
-- session_questions — staff only. It carries voided_at and the snapshot; a
-- student-readable order_index would also leak how many questions remain
-- before the runner reveals it.
-- ============================================================================
grant select, insert, update on public.session_questions to authenticated;

create policy session_questions_staff_all on public.session_questions
  for all to authenticated
  using (public.has_capability(public.session_course_id(session_id), 'view_analytics'))
  with check (public.has_capability(public.session_course_id(session_id), 'run_sessions'));

-- ============================================================================
-- session_participants — own row only. The top 10 comes from
-- get_leaderboard_top(), never from a client-side query (§8.4).
-- ============================================================================
grant select on public.session_participants to authenticated;

create policy session_participants_own_row on public.session_participants
  for select to authenticated
  using (public.is_my_student_id(student_id));

create policy session_participants_staff_read on public.session_participants
  for select to authenticated
  using (public.has_capability(public.session_course_id(session_id), 'view_analytics'));

-- ============================================================================
-- answers — SELECT own row only. INSERT happens exclusively through
-- submit_answer(). There is NO UPDATE POLICY AND NO DELETE POLICY, by design
-- (§3.7): an answer cannot be changed after reveal, and the absence of a policy
-- is the enforcement (tests 3 and 6).
-- ============================================================================
grant select on public.answers to authenticated;

create policy answers_own_read on public.answers
  for select to authenticated
  using (public.is_my_student_id(student_id));

create policy answers_staff_read on public.answers
  for select to authenticated
  using (public.has_capability(public.session_course_id(session_id), 'view_analytics'));

-- ============================================================================
-- session_progress — staff only (§3.7). No student grant at all.
-- ============================================================================
grant select on public.session_progress to authenticated;

create policy session_progress_staff_read on public.session_progress
  for select to authenticated
  using (public.has_capability(public.session_course_id(session_id), 'view_analytics'));

-- ============================================================================
-- course_standings / standings_snapshots — own row for students; the board
-- itself is served by RPC subject to the visibility setting (§7.4).
-- ============================================================================
grant select on public.course_standings, public.standings_snapshots to authenticated;

create policy course_standings_own_row on public.course_standings
  for select to authenticated
  using (public.is_my_student_id(student_id));

create policy course_standings_staff_read on public.course_standings
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

create policy standings_snapshots_staff_read on public.standings_snapshots
  for select to authenticated
  using (public.has_capability(course_id, 'view_analytics'));

-- ============================================================================
-- audit_log — staff read, nobody writes from the client.
-- ============================================================================
grant select on public.audit_log to authenticated;

create policy audit_log_staff_read on public.audit_log
  for select to authenticated
  using (course_id is not null and public.has_capability(course_id, 'view_analytics'));

-- ============================================================================
-- Realtime replication is enabled on sessions and access_requests ONLY (§12).
-- Enabling it on `answers` would defeat §3.7 outright — it is called out in the
-- risk register as a Critical-impact mistake, so it gets an explicit guard
-- rather than a convention.
-- ============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.sessions;
    alter publication supabase_realtime add table public.access_requests;
  end if;
end;
$$;

create or replace function public.assert_realtime_scope()
returns table (table_name text, ok boolean)
language sql
stable
as $$
  select pt.tablename::text,
         pt.tablename in ('sessions', 'access_requests') as ok
    from pg_publication_tables pt
   where pt.pubname = 'supabase_realtime'
$$;

comment on function public.assert_realtime_scope() is
  'CI guard for PRD §12 / risk register: every row must have ok = true.';
