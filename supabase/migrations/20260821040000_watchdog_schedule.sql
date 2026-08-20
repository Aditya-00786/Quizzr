-- ============================================================================
-- 0012 — Enable pg_cron and pg_net, schedule the watchdog, fix the HTTP call
-- PRD §4.3
--
-- Two problems this fixes.
--
-- 1. pg_cron was never enabled, so migration 0008 took its graceful path and
--    the watchdog was NOT scheduled. `select * from cron.job` failed with
--    "relation cron.job does not exist". Auto-close was therefore proposed only
--    by the runner's dashboard, with nothing independently guaranteeing it —
--    exactly the gap test 45 exists to catch.
--
-- 2. watchdog_tick() called `extensions.http_post(url, jsonb, jsonb)`. Both
--    parts were wrong:
--
--      - pg_net installs its functions into schema `net`, not `extensions`, so
--        the guard never matched and the call would never have fired.
--      - the third POSITIONAL argument of net.http_post is `params` (the query
--        string), not `headers`. Had the schema been right, the watchdog would
--        have appended the shared secret to the URL as a query parameter and
--        sent no Content-Type at all. Secrets in query strings get logged by
--        every proxy in the path.
--
--    The call now uses NAMED arguments, which is the only way to be sure which
--    slot each value lands in.
--
-- pg_cron 1.6 supports second-level schedules, so the PRD's 2s cadence is used
-- directly rather than the one-minute fallback.
-- ============================================================================

do $$
begin
  create extension if not exists pg_cron;
  raise notice 'pg_cron ready';
exception when others then
  raise warning 'could not create pg_cron (%). Enable it in Database → Extensions, then re-run this migration.', sqlerrm;
end;
$$;

do $$
begin
  create extension if not exists pg_net with schema extensions;
  raise notice 'pg_net ready';
exception when others then
  begin
    create extension if not exists pg_net;
    raise notice 'pg_net ready (default schema)';
  exception when others then
    raise warning 'could not create pg_net (%). The watchdog will mark closes but not invoke advance_session.', sqlerrm;
  end;
end;
$$;

-- ----------------------------------------------------------------------------
-- watchdog_tick, with the HTTP call corrected.
--
-- The two config keys below are absent until Phase 2 wires the Edge Function:
--
--   advance_session_url      the deployed advance_session endpoint
--   watchdog_shared_secret   proves the caller is the watchdog, not the internet
--
-- config() returns NULL for a missing key, so until they are set the watchdog
-- marks close_requested_at and stops there — visible to any live dashboard,
-- which is the correct behaviour before advance_session exists.
-- ----------------------------------------------------------------------------
create or replace function public.watchdog_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, net, pg_temp
as $$
declare
  v_overshoot_ms integer := public.config_int('watchdog_overshoot_ms');
  v_idle_hours   integer := public.config_int('abandon_after_idle_hours');
  v_due          integer := 0;
  v_abandoned    integer := 0;
  v_endpoint     text := public.config('advance_session_url');
  v_secret       text := public.config('watchdog_shared_secret');
  v_can_post     boolean := to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
  r              record;
begin
  for r in
    select s.id as session_id, s.current_question_id, s.state
      from public.sessions s
     where s.state = 'QUESTION_ACTIVE'
       and s.deleted_at is null
       and s.deadline_at is not null
       and now() > s.deadline_at + make_interval(secs => v_overshoot_ms / 1000.0)
  loop
    update public.session_questions
       set close_requested_at = coalesce(close_requested_at, now())
     where session_id = r.session_id
       and question_id = r.current_question_id;

    v_due := v_due + 1;

    if v_endpoint is not null and v_can_post then
      -- NAMED arguments. Positionally, the third slot is `params`, which would
      -- put the shared secret in the query string.
      perform net.http_post(
        url     => v_endpoint,
        body    => jsonb_build_object(
                     'sessionId', r.session_id,
                     'expectedFromState', r.state,
                     'action', 'FORCE_CLOSE',
                     'source', 'watchdog'
                   ),
        headers => jsonb_build_object(
                     'Content-Type', 'application/json',
                     'x-watchdog-secret', coalesce(v_secret, '')
                   )
      );
    end if;
  end loop;

  update public.sessions
     set state = 'ABANDONED', ended_at = now()
   where state not in ('ENDED', 'ABANDONED')
     and deleted_at is null
     and last_activity_at < now() - make_interval(hours => v_idle_hours);

  get diagnostics v_abandoned = row_count;

  return jsonb_build_object(
    'closesRequested', v_due,
    'abandoned', v_abandoned,
    'canInvokeAdvance', v_endpoint is not null and v_can_post
  );
end;
$$;

revoke all on function public.watchdog_tick() from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Schedule at the PRD's 2s cadence, falling back to the one-minute floor with
-- an internal loop on a pg_cron older than 1.5.
-- ----------------------------------------------------------------------------
do $$
declare
  v_schedule text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise warning 'pg_cron unavailable — watchdog NOT scheduled. Test 45 cannot pass.';
    return;
  end if;

  begin
    perform cron.unschedule('quizzr-watchdog');
  exception when others then null;
  end;

  begin
    perform cron.schedule('quizzr-watchdog', '2 seconds', 'select public.watchdog_tick();');
  exception when others then
    perform cron.schedule('quizzr-watchdog', '* * * * *', $inner$
      do $loop$
      declare i integer;
      begin
        for i in 1..30 loop
          perform public.watchdog_tick();
          perform pg_sleep(2);
        end loop;
      end;
      $loop$;
    $inner$);
  end;

  select schedule into v_schedule from cron.job where jobname = 'quizzr-watchdog';
  assert v_schedule is not null, 'watchdog job was not created';
  raise notice 'watchdog scheduled at: %', v_schedule;
end;
$$;
