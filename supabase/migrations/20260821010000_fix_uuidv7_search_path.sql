-- ============================================================================
-- 0009 — Fix: uuid_generate_v7() must carry its own search_path
--
-- Symptom: inserting a roster row failed with
--   "function gen_random_bytes(integer) does not exist"
-- while inserting a course succeeded, which is what made it confusing.
--
-- Cause: pgcrypto lives in the `extensions` schema on Supabase, and
-- uuid_generate_v7() had no search_path of its own — so it resolved
-- gen_random_bytes against whatever the CALLER had. A direct insert from
-- PostgREST sees `extensions`, but an insert performed inside a SECURITY DEFINER
-- trigger pinned to `set search_path = public` does not. roster has such a
-- trigger (record_roster_section writes roster_section_history, whose id
-- defaults to this function), so the roster path failed and the course path did
-- not.
--
-- Fix: pin the function's own search_path. `public, extensions` resolves
-- pgcrypto whether it was installed into extensions (Supabase) or into public
-- (a vanilla Postgres), which keeps Appendix A's self-hosted port working
-- unchanged. pg_temp is pinned last as the standard hardening for a function
-- with a fixed search_path.
--
-- Generalisable rule: every function that may be reached from inside a
-- SECURITY DEFINER context needs an explicit search_path. Relying on the
-- caller's is what produced a failure in one table and not another.
-- ============================================================================

create or replace function public.uuid_generate_v7()
returns uuid
language plpgsql
volatile
set search_path = public, extensions, pg_temp
as $$
declare
  unix_ts_ms bytea;
  uuid_bytes bytea;
begin
  unix_ts_ms := substring(
    int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3
  );
  uuid_bytes := unix_ts_ms || gen_random_bytes(10);
  uuid_bytes := set_byte(uuid_bytes, 6, (get_byte(uuid_bytes, 6) & 15) | 112);
  uuid_bytes := set_byte(uuid_bytes, 8, (get_byte(uuid_bytes, 8) & 63) | 128);
  return encode(uuid_bytes, 'hex')::uuid;
end;
$$;

-- Prove it works from inside the exact context that failed: a SECURITY DEFINER
-- function whose search_path is public only.
do $$
declare
  v_id uuid;
begin
  create or replace function public._uuidv7_search_path_probe()
  returns uuid
  language plpgsql
  security definer
  set search_path = public
  as $probe$
  begin
    return public.uuid_generate_v7();
  end;
  $probe$;

  v_id := public._uuidv7_search_path_probe();
  assert substring(v_id::text, 15, 1) = '7', 'probe did not return a v7 uuid';

  drop function public._uuidv7_search_path_probe();
  raise notice 'uuid_generate_v7 resolves pgcrypto from a pinned search_path';
end;
$$;
