-- ============================================================================
-- 0002 — Courses, sections, members, roster, access requests
-- PRD §3.1–§3.5, §7.1, §11
-- ============================================================================

create table public.courses (
  id          uuid primary key default public.uuid_generate_v7(),
  course_code text not null,
  course_name text not null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  deleted_by  uuid,
  delete_reason text
);

create table public.course_settings (
  course_id                 uuid primary key references public.courses(id) on delete cascade,
  per_quiz_marks_enabled    boolean not null default true,
  per_quiz_max_marks        numeric(6, 2),
  cumulative_bonus_enabled  boolean not null default true,
  drop_lowest_n             integer not null default 0 check (drop_lowest_n >= 0),
  cutoff_top_n              integer check (cutoff_top_n > 0),
  standings_visibility      text    not null default 'on_publish'
                              check (standings_visibility in ('live', 'on_publish')),
  standings_published_at    timestamptz,
  schedule_window_warn_hours integer not null default 24 check (schedule_window_warn_hours > 0)
  -- speed_weight is deliberately NOT here: §6.1 makes it per bank, and two
  -- places to configure one scoring input is how the live path and a recompute
  -- come to disagree.
);

-- ----------------------------------------------------------------------------
-- Course membership (§3.1). Replaces courses.instructor_id from the outset —
-- retrofitting a role model onto working policies is the expensive path.
-- ----------------------------------------------------------------------------
create table public.course_members (
  id        uuid primary key default public.uuid_generate_v7(),
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id   uuid,
  email     text not null check (email = lower(email)),
  role      text not null check (role in ('owner', 'co_instructor', 'ta')),
  added_by  uuid,
  added_at  timestamptz not null default now(),
  unique (course_id, email)
);

create index course_members_course_email_idx on public.course_members (course_id, email);
create index course_members_user_idx on public.course_members (user_id);

-- Written here rather than in 0001 because it reads course_members.
-- Matches on user_id when the member has signed in at least once, and on email
-- before that, so a member added by email has capability from the first login.
create or replace function public.has_capability(p_course_id uuid, p_capability text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.course_members cm
      join public.role_capabilities rc on rc.role = cm.role
     where cm.course_id = p_course_id
       and rc.capability = p_capability
       and (cm.user_id = auth.uid() or cm.email = public.auth_email())
  )
$$;

-- ----------------------------------------------------------------------------
-- Sections (§7.1). The UNIQUE(id, course_id) exists so roster can carry a
-- composite foreign key and its denormalised course_id cannot drift.
-- ----------------------------------------------------------------------------
create table public.sections (
  id             uuid primary key default public.uuid_generate_v7(),
  course_id      uuid not null references public.courses(id) on delete cascade,
  name           text not null,
  timetable_note text,
  created_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  unique (course_id, name),
  unique (id, course_id)
);

create index sections_course_idx on public.sections (course_id);

-- ----------------------------------------------------------------------------
-- Roster (§3.4). email is the ONLY thing that grants access, resolved once at
-- build or approval time.
--
-- course_id is denormalised deliberately. The PRD asks for "one roster row per
-- (course, email)" and "email NOT IN course_members of the same course", and
-- neither is expressible against section_id alone. With the composite FK below,
-- course_id cannot disagree with the section's course, so this buys a real
-- unique constraint instead of a trigger that races under concurrent upsert.
--
-- A student who changes section keeps ONE roster row (section_id is updated),
-- which is what keeps answers.student_id stable across a move. The section
-- history lives in roster_section_history so quiz slots can be evaluated
-- against the right section per quiz date (§3.4.3, test 42).
-- ----------------------------------------------------------------------------
create table public.roster (
  id            uuid primary key default public.uuid_generate_v7(),
  course_id     uuid not null,
  section_id    uuid not null,
  student_name  text not null,
  bits_id       text,
  email         text not null check (email = lower(email)),
  display_name  text not null,
  added_at      timestamptz not null default now(),
  added_via     text not null check (added_via in ('csv', 'manual', 'access_request')),
  bound_by      uuid,
  bound_at      timestamptz,
  moved_from_section_id uuid references public.sections(id),
  -- Removing a student must not delete their historical answers (§9.1), so
  -- removal is a soft flag, never a delete.
  removed_at    timestamptz,
  removed_by    uuid,
  foreign key (section_id, course_id) references public.sections(id, course_id),
  unique (course_id, email)
);

create index roster_section_email_idx on public.roster (section_id, email);
create index roster_course_email_idx on public.roster (course_id, email);

create table public.roster_section_history (
  id         uuid primary key default public.uuid_generate_v7(),
  roster_id  uuid not null references public.roster(id) on delete cascade,
  section_id uuid not null references public.sections(id),
  from_at    timestamptz not null default now(),
  to_at      timestamptz,
  moved_by   uuid
);

create index roster_section_history_roster_idx
  on public.roster_section_history (roster_id, from_at desc);

-- ----------------------------------------------------------------------------
-- §3.2 — the TA integrity constraint, the single most important guard in the
-- schema. A person MUST NOT hold a course_members row and a roster row in any
-- section of the same course. Enforced from BOTH directions, and re-checked
-- when an access request is approved (the approval path goes through
-- roster INSERT/UPDATE, so this trigger covers it).
-- ----------------------------------------------------------------------------
create or replace function public.assert_no_role_conflict_on_roster()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.course_members cm
     where cm.course_id = new.course_id
       and cm.email = new.email
  ) then
    raise exception 'ERR_ROLE_CONFLICT: % holds a staff role on this course', new.email
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- No column list on constraint triggers: PostgreSQL accepts UPDATE OF only on
-- ordinary triggers, and a wrong guess here fails the whole migration.
create constraint trigger roster_no_role_conflict
  after insert or update on public.roster
  deferrable initially immediate
  for each row execute function public.assert_no_role_conflict_on_roster();

create or replace function public.assert_no_role_conflict_on_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.roster r
     where r.course_id = new.course_id
       and r.email = new.email
  ) then
    raise exception 'ERR_ROLE_CONFLICT: % is on a roster for this course', new.email
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create constraint trigger course_members_no_role_conflict
  after insert or update on public.course_members
  deferrable initially immediate
  for each row execute function public.assert_no_role_conflict_on_member();

-- Keep the section history in step with the roster row, so no write path can
-- move a student without leaving a record (§3.4.3).
create or replace function public.record_roster_section()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.roster_section_history (roster_id, section_id, from_at, moved_by)
    values (new.id, new.section_id, new.added_at, new.bound_by);
  elsif new.section_id is distinct from old.section_id then
    update public.roster_section_history
       set to_at = now()
     where roster_id = new.id and to_at is null;
    insert into public.roster_section_history (roster_id, section_id, moved_by)
    values (new.id, new.section_id, auth.uid());
  end if;
  return new;
end;
$$;

create trigger roster_section_history_trg
  after insert or update of section_id on public.roster
  for each row execute function public.record_roster_section();

-- ----------------------------------------------------------------------------
-- Access requests (§3.5). The escape hatch that makes P3 true.
-- Students INSERT and SELECT their own; status is staff-only (§3.7).
-- ----------------------------------------------------------------------------
create table public.access_requests (
  id                     uuid primary key default public.uuid_generate_v7(),
  course_id              uuid not null references public.courses(id) on delete cascade,
  requester_email        text not null check (requester_email = lower(requester_email)),
  requester_display_name text,
  submitted_bits_id      text,
  note                   text check (note is null or length(note) <= 280),
  status                 text not null default 'pending'
                           check (status in ('pending', 'approved', 'declined', 'blocked')),
  created_at             timestamptz not null default now(),
  resolved_by            uuid,
  resolved_at            timestamptz,
  decline_reason         text,
  bound_roster_id        uuid references public.roster(id)
);

-- One open request per student per course (§3.5.1). A partial unique index is
-- the whole rate limit at this level; the per-day cap lives in request_access().
create unique index access_requests_one_pending_idx
  on public.access_requests (course_id, requester_email)
  where status = 'pending';

create index access_requests_course_status_idx
  on public.access_requests (course_id, status);
create index access_requests_email_idx
  on public.access_requests (requester_email, created_at desc);

-- ----------------------------------------------------------------------------
-- Audit log (§11). Covers transitions, voids, deletes, settings and member
-- changes, section moves, approvals and denials, publishes, and exports.
-- ----------------------------------------------------------------------------
create table public.audit_log (
  id         uuid primary key default public.uuid_generate_v7(),
  actor_id   uuid,
  actor_email text,
  action     text not null,
  course_id  uuid,
  quiz_id    uuid,
  session_id uuid,
  payload    jsonb not null default '{}'::jsonb,
  at         timestamptz not null default now()
);

create index audit_log_course_at_idx on public.audit_log (course_id, at desc);
