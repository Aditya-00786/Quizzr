-- ============================================================================
-- 0001 — Foundation: extensions, config, UUIDv7, capability model, identity
-- PRD §2.4 (conventions), §3.1 (capabilities), §3.3 (layered enforcement)
--
-- Conventions enforced throughout: no Postgres enums (text + CHECK),
-- timestamptz in UTC, flat schema with explicit foreign keys.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- UUIDv7 (§2.4). Application code generates keys, but submit_answer() inserts
-- from SQL, so both paths need the same generator or exported IDs stop sorting
-- by creation time.
-- ----------------------------------------------------------------------------
create or replace function public.uuid_generate_v7()
returns uuid
language plpgsql
volatile
as $$
declare
  unix_ts_ms bytea;
  uuid_bytes bytea;
begin
  unix_ts_ms := substring(
    int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3
  );
  uuid_bytes := unix_ts_ms || gen_random_bytes(10);
  -- version 7 in the high nibble of byte 6
  uuid_bytes := set_byte(uuid_bytes, 6, (get_byte(uuid_bytes, 6) & 15) | 112);
  -- RFC 4122 variant in the top two bits of byte 8
  uuid_bytes := set_byte(uuid_bytes, 8, (get_byte(uuid_bytes, 8) & 63) | 128);
  return encode(uuid_bytes, 'hex')::uuid;
end;
$$;

-- ----------------------------------------------------------------------------
-- Runtime configuration. A one-row-per-key table rather than a GUC so that
-- `supabase db push` needs no elevated ALTER DATABASE, and so the accessor is
-- a plain SECURITY DEFINER function students hold no privilege behind.
-- ----------------------------------------------------------------------------
create table public.app_config (
  key   text primary key,
  value text not null
);

insert into public.app_config (key, value) values
  ('allowed_email_domain',        'goa.bits-pilani.ac.in'),
  ('latency_grace_ms',            '300'),
  ('late_submit_grace_ms',        '1500'),
  ('watchdog_overshoot_ms',       '3000'),
  ('abandon_after_idle_hours',    '4'),
  ('access_requests_per_day',     '3');

create or replace function public.config(p_key text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select value from public.app_config where key = p_key
$$;

create or replace function public.config_int(p_key text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select public.config(p_key)::integer
$$;

-- ----------------------------------------------------------------------------
-- Identity (§3.3). Email is the join key everywhere; it is always lowercased
-- on the way in and never derived at query time (§3.4).
-- ----------------------------------------------------------------------------
create or replace function public.auth_email()
returns text
language sql
stable
as $$
  select nullif(lower(coalesce(auth.jwt() ->> 'email', '')), '')
$$;

create or replace function public.auth_display_name()
returns text
language sql
stable
as $$
  select nullif(auth.jwt() -> 'user_metadata' ->> 'full_name', '')
$$;

-- Domain restriction, the database half of §3.3. The frontend check exists only
-- for error messaging; this is the authoritative one.
create or replace function public.is_allowed_domain(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_email is not null
     and p_email = lower(p_email)
     and p_email like ('%@' || public.config('allowed_email_domain'))
$$;

create or replace function public.auth_is_campus_account()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_allowed_domain(public.auth_email())
$$;

-- ----------------------------------------------------------------------------
-- Capability model (§3.1). One table, seeded from the PRD matrix, so the
-- authorisation rules are readable as data instead of buried in CASE arms.
-- Every RLS policy is written against has_capability(), never against a role
-- name, which is what makes adding a role later a data change.
-- ----------------------------------------------------------------------------
create table public.role_capabilities (
  role       text not null check (role in ('owner', 'co_instructor', 'ta')),
  capability text not null,
  primary key (role, capability)
);

insert into public.role_capabilities (role, capability) values
  -- owner: everything
  ('owner', 'manage_members'),
  ('owner', 'manage_course'),
  ('owner', 'manage_roster'),
  ('owner', 'approve_access'),
  ('owner', 'author_banks'),
  ('owner', 'publish_bank'),
  ('owner', 'run_sessions'),
  ('owner', 'void_questions'),
  ('owner', 'view_analytics'),
  ('owner', 'publish_standings'),
  ('owner', 'export_csv'),
  ('owner', 'delete_entities'),
  -- co-instructor: everything except member management and deletion
  ('co_instructor', 'manage_course'),
  ('co_instructor', 'manage_roster'),
  ('co_instructor', 'approve_access'),
  ('co_instructor', 'author_banks'),
  ('co_instructor', 'publish_bank'),
  ('co_instructor', 'run_sessions'),
  ('co_instructor', 'void_questions'),
  ('co_instructor', 'view_analytics'),
  ('co_instructor', 'publish_standings'),
  ('co_instructor', 'export_csv'),
  -- TA: authoring and running, but no roster power, no export, no deletion.
  -- Publishing a bank is included deliberately (§3.1) — authoring without it
  -- is hollow, and content quality is protected by publish-time validation.
  ('ta', 'author_banks'),
  ('ta', 'publish_bank'),
  ('ta', 'run_sessions'),
  ('ta', 'void_questions'),
  ('ta', 'view_analytics');
