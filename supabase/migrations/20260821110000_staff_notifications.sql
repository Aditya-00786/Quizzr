-- ============================================================================
-- 0019 — Staff notifications
-- PRD §6.6 ("TA voids ... notify owner and co-instructors")
--
-- §6.6 requires a TA's void to be immediate, visible and reversible. Immediate
-- and reversible are already true; "visible" needs somewhere for the notice to
-- land, and the audit log is the wrong place for it — audit_log is an append-only
-- record of what happened, with no notion of whether anyone has read a given
-- entry. A notification that cannot be marked read is a notification nobody
-- trusts.
--
-- So: one small table, acknowledged per member. It also serves the destructive
-- confirmations of §10 in Phase 4.
-- ============================================================================

create table public.staff_notifications (
  id         uuid primary key default public.uuid_generate_v7(),
  course_id  uuid not null references public.courses(id) on delete cascade,
  kind       text not null check (kind in ('ta_void', 'ta_unvoid', 'quiz_deleted', 'settings_changed')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  -- Acknowledged per member, because "the owner has seen it" and "a
  -- co-instructor has seen it" are different facts.
  acknowledged_by uuid,
  acknowledged_at timestamptz
);

create index staff_notifications_course_idx
  on public.staff_notifications (course_id, created_at desc)
  where acknowledged_at is null;

alter table public.staff_notifications enable row level security;

grant select, update on public.staff_notifications to authenticated;

-- Only the members who can act on a void see it: owners and co-instructors hold
-- manage_course, TAs do not. A TA does not need a notice about their own action.
create policy staff_notifications_read on public.staff_notifications
  for select to authenticated
  using (public.has_capability(course_id, 'manage_course'));

create policy staff_notifications_acknowledge on public.staff_notifications
  for update to authenticated
  using (public.has_capability(course_id, 'manage_course'))
  with check (public.has_capability(course_id, 'manage_course'));

-- Inserts come from Edge Functions under the service role, never from a client.

do $$
begin
  assert has_table_privilege('authenticated', 'public.staff_notifications', 'SELECT'),
    'staff must be able to read notifications';
  assert not has_table_privilege('anon', 'public.staff_notifications', 'SELECT'),
    'anon must not read notifications';
  raise notice 'staff_notifications ready';
end;
$$;
