-- ============================================================================
-- 0021 — Fix: the watchdog's HTTP call needs an Authorization header
-- PRD §4.3, test 45
--
-- Symptom: on the hosted project, with configure_watchdog() reporting
-- canCloseWithoutClient = true, a question left past its deadline was still not
-- closed. Reproduced by hand:
--
--   POST /functions/v1/advance_session  (x-watchdog-secret only, no Authorization)
--   -> 401 {"code":"UNAUTHORIZED_NO_AUTH_HEADER"}
--
-- Cause: deployed Edge Functions verify a JWT AT THE GATEWAY, before any of the
-- function's own code runs. watchdog_tick sent only the shared secret, so the
-- request never reached the handler. The tell is that a deliberately wrong
-- secret returned the gateway's 401 rather than the function's own
-- ERR_BAD_SECRET. This never surfaced locally because `functions serve
-- --no-verify-jwt` has no gateway check.
--
-- Fix: send the ANON key as the bearer token.
--
-- Why the anon key rather than deploying with --no-verify-jwt:
--   - --no-verify-jwt removes the gateway check for every caller, leaving the
--     function's own auth as the only control. That auth is real (resolveCaller
--     plus requireCapability for staff, the shared secret for the watchdog), but
--     losing the backstop for an operational convenience is a bad trade.
--   - The anon key is already public — it ships inside the browser bundle — so
--     storing it here adds no exposure. Storing the SERVICE ROLE key would: it
--     would put a copy of the most powerful credential in a table and in
--     net._http_request rows, purely to satisfy a header.
--
-- The shared secret still does the real work: it is what distinguishes the
-- watchdog from anyone else holding the public anon key, and the function
-- restricts that path to closing a question.
-- ============================================================================

-- The previous single-argument version has to go, or a one-argument call becomes
-- ambiguous against the new signature's default and Postgres refuses to choose.
drop function if exists public.configure_watchdog(text);

create or replace function public.configure_watchdog(
  p_url text,
  p_anon_key text default null
)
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

  -- Optional so an existing key is not wiped by a call that only changes the URL.
  if p_anon_key is not null and btrim(p_anon_key) <> '' then
    insert into public.app_config (key, value) values ('watchdog_anon_key', btrim(p_anon_key))
    on conflict (key) do update set value = excluded.value;
  end if;

  select schedule into v_schedule from cron.job where jobname = 'quizzr-watchdog';

  return jsonb_build_object(
    'endpoint', public.config('advance_session_url'),
    'secretConfigured', public.config('watchdog_shared_secret') is not null,
    -- A local stack needs no bearer token; a deployed function does.
    'authKeyConfigured', public.config('watchdog_anon_key') is not null,
    'pgNetAvailable', v_has_net,
    'pgCronAvailable', v_has_cron,
    'schedule', v_schedule,
    'canCloseWithoutClient',
      public.config('advance_session_url') is not null and v_has_net and v_has_cron,
    -- Distinguished from the above because this is the one that was silently
    -- false: everything was configured and the call was still rejected.
    'willPassGatewayAuth',
      public.config('advance_session_url') is null
      or public.config('advance_session_url') like 'http://%'
      or public.config('watchdog_anon_key') is not null
  );
end;
$$;

revoke all on function public.configure_watchdog(text, text) from anon, authenticated;

-- ----------------------------------------------------------------------------
-- watchdog_tick, now sending the bearer token.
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
  v_anon         text := public.config('watchdog_anon_key');
  v_can_post     boolean := to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null;
  v_headers      jsonb;
  r              record;
begin
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-watchdog-secret', coalesce(v_secret, '')
  );

  -- The gateway requires a valid JWT; the anon key is one, and is public.
  if v_anon is not null then
    v_headers := v_headers
      || jsonb_build_object('Authorization', 'Bearer ' || v_anon)
      || jsonb_build_object('apikey', v_anon);
  end if;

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
      perform net.http_post(
        url     => v_endpoint,
        body    => jsonb_build_object(
                     'sessionId', r.session_id,
                     'expectedFromState', r.state,
                     'action', 'FORCE_CLOSE',
                     'source', 'watchdog'
                   ),
        headers => v_headers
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
-- A diagnostic, because this failure was invisible from SQL: pg_net records
-- every response, and reading it is how you tell "not configured" apart from
-- "configured and being refused".
-- ----------------------------------------------------------------------------
create or replace function public.watchdog_recent_calls(p_limit integer default 10)
returns table (
  id          bigint,
  status_code integer,
  error_msg   text,
  created     timestamptz
)
language sql
stable
security definer
set search_path = public, net, extensions, pg_temp
as $$
  select r.id, r.status_code, r.error_msg, r.created
    from net._http_response r
   order by r.created desc
   limit p_limit
$$;

revoke all on function public.watchdog_recent_calls(integer) from anon, authenticated;

comment on function public.watchdog_recent_calls(integer) is
  'Recent pg_net responses. A 401 here means the watchdog is being refused at the gateway (PRD §4.3).';
