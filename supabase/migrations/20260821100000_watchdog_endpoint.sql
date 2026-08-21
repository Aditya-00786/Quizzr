-- ============================================================================
-- 0018 — Give the watchdog an endpoint and a secret
-- PRD §4.3, test 45
--
-- Until now watchdog_tick() only marked close_requested_at, because
-- advance_session_url was unset. That leaves auto-close dependent on the
-- runner's dashboard being alive — precisely the single point of failure §4.3
-- says must not exist. Test 45 (instructor tab killed mid-question → the
-- question closes within 5s of the deadline) cannot pass without this.
--
-- The shared secret is GENERATED here rather than written into the repo. Both
-- ends read it from app_config — watchdog_tick sends it, advance_session
-- compares it — so no human ever needs to see it and it cannot leak through
-- version control.
--
-- The endpoint differs per environment (a local stack reaches the functions
-- runtime through Kong on the Docker network; a hosted project uses its own
-- URL), so it is set by calling configure_watchdog() rather than hardcoded.
-- ============================================================================

-- A secret exists from now on, whether or not an endpoint is configured yet.
insert into public.app_config (key, value)
select 'watchdog_shared_secret', encode(extensions.gen_random_bytes(32), 'hex')
where not exists (select 1 from public.app_config where key = 'watchdog_shared_secret');

/**
 * Point the watchdog at a deployed advance_session, and report what it will do.
 *
 * Hosted:  select public.configure_watchdog(
 *            'https://<project-ref>.supabase.co/functions/v1/advance_session');
 * Local:   select public.configure_watchdog(
 *            'http://supabase_kong_<project>:8000/functions/v1/advance_session');
 */
create or replace function public.configure_watchdog(p_url text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_has_net boolean := to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
  v_has_cron boolean := exists (select 1 from pg_extension where extname = 'pg_cron');
  v_schedule text;
begin
  if p_url is null or btrim(p_url) = '' then
    delete from public.app_config where key = 'advance_session_url';
  else
    insert into public.app_config (key, value) values ('advance_session_url', btrim(p_url))
    on conflict (key) do update set value = excluded.value;
  end if;

  select schedule into v_schedule from cron.job where jobname = 'quizzr-watchdog';

  return jsonb_build_object(
    'endpoint', public.config('advance_session_url'),
    'secretConfigured', public.config('watchdog_shared_secret') is not null,
    'pgNetAvailable', v_has_net,
    'pgCronAvailable', v_has_cron,
    'schedule', v_schedule,
    -- The one thing worth reading: false means the watchdog can only mark, and
    -- a dead instructor tab leaves the question open.
    'canCloseWithoutClient', public.config('advance_session_url') is not null and v_has_net and v_has_cron
  );
end;
$$;

revoke all on function public.configure_watchdog(text) from anon, authenticated;

comment on function public.configure_watchdog(text) is
  'Sets the advance_session endpoint the pg_cron watchdog calls (PRD §4.3).';
