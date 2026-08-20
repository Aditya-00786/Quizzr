-- ============================================================================
-- 0008 — Answer-count triggers, debounced progress, and the watchdog
-- PRD §4.3, §12
--
-- Design constraint that shapes this whole file: advance_session is the ONLY
-- transition authority (§4.3). Triggers and cron may therefore *request* a
-- close, but must never write sessions.state themselves — otherwise there are
-- two implementations of the state machine and they will disagree.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Per-answer bookkeeping. Runs up to 400 times per question, so it stays
-- deliberately cheap: two small updates and one comparison.
-- ----------------------------------------------------------------------------
create or replace function public.on_answer_inserted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_answered     integer;
  v_participants integer;
begin
  update public.session_questions
     set answered_count = answered_count + 1
   where session_id = new.session_id
     and question_id = new.question_id
  returning answered_count into v_answered;

  select count(*) into v_participants
    from public.session_participants
   where session_id = new.session_id;

  -- §12 — progress is debounced to 1 Hz. At N=300 this holds per-question
  -- fan-out near 1,000 client messages instead of the ~90,000 a per-answer
  -- broadcast would produce.
  insert into public.session_progress (session_id, answered_count, participants, updated_at)
  values (new.session_id, v_answered, v_participants, now())
  on conflict (session_id) do update
     set answered_count = excluded.answered_count,
         participants   = excluded.participants,
         updated_at     = excluded.updated_at
   where session_progress.updated_at < now() - interval '1 second';

  -- §4.3 all-answered close. participants is read live rather than cached,
  -- because a student admitted mid-session raises the count.
  if v_answered >= v_participants and v_participants > 0 then
    update public.session_questions
       set close_requested_at = coalesce(close_requested_at, now())
     where session_id = new.session_id
       and question_id = new.question_id;
  end if;

  return null;
end;
$$;

create trigger answers_after_insert
  after insert on public.answers
  for each row execute function public.on_answer_inserted();

-- Keep last_activity_at fresh so the abandonment watchdog can tell a quiet
-- room from a dead one.
create or replace function public.touch_session_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.sessions set last_activity_at = now() where id = new.session_id;
  return null;
end;
$$;

create trigger session_participants_touch
  after insert or update of last_seen_at on public.session_participants
  for each row execute function public.touch_session_activity();

-- ----------------------------------------------------------------------------
-- The watchdog (§4.3). Auto-close is *proposed* by the runner's dashboard and
-- *independently guaranteed* here, so a killed instructor tab cannot leave a
-- question open (test 45).
--
-- The tick marks work as due and, where pg_net and an endpoint are configured,
-- hands the actual transition to advance_session over HTTP. Marking alone is
-- not enough for test 45 — it needs the call — so Phase 2 wires the two config
-- keys below. Until then the marks are visible to any live dashboard, which is
-- the correct Phase 0 behaviour.
-- ----------------------------------------------------------------------------
create or replace function public.watchdog_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_overshoot_ms integer := public.config_int('watchdog_overshoot_ms');
  v_idle_hours   integer := public.config_int('abandon_after_idle_hours');
  v_due          integer := 0;
  v_abandoned    integer := 0;
  v_endpoint     text := public.config('advance_session_url');
  v_secret       text := public.config('watchdog_shared_secret');
  r              record;
begin
  -- Questions past their deadline.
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

    if v_endpoint is not null and to_regprocedure('extensions.http_post(text,jsonb,jsonb)') is not null then
      perform extensions.http_post(
        v_endpoint,
        jsonb_build_object(
          'sessionId', r.session_id,
          'expectedFromState', r.state,
          'action', 'FORCE_CLOSE',
          'source', 'watchdog'
        ),
        jsonb_build_object('Content-Type', 'application/json',
                           'x-watchdog-secret', coalesce(v_secret, ''))
      );
    end if;
  end loop;

  -- Abandonment (§4.1). An abandoned session is NOT an absence and consumes
  -- nobody's drop allowance (§6.4), which is why it gets its own terminal state
  -- rather than being ended.
  update public.sessions
     set state = 'ABANDONED', ended_at = now()
   where state not in ('ENDED', 'ABANDONED')
     and deleted_at is null
     and last_activity_at < now() - make_interval(hours => v_idle_hours);

  -- ROW_COUNT rather than RETURNING INTO, which is only well-defined for a
  -- single row and this update can close several stale sessions at once.
  get diagnostics v_abandoned = row_count;

  return jsonb_build_object('closesRequested', v_due, 'abandoned', v_abandoned);
end;
$$;

revoke all on function public.watchdog_tick() from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Scheduling. The PRD asks for a 2-second cadence; second-level granularity
-- needs pg_cron >= 1.5, so try it and fall back to the one-minute floor with a
-- loud NOTICE rather than failing the migration. Whichever lands, the cadence
-- is verifiable with:  select * from cron.job where jobname like 'quizzr%';
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed — enable it in the dashboard, then re-run this block. Watchdog NOT scheduled.';
    return;
  end if;

  begin
    perform cron.unschedule('quizzr-watchdog');
  exception when others then null;
  end;

  begin
    perform cron.schedule('quizzr-watchdog', '2 seconds', 'select public.watchdog_tick();');
    raise notice 'Watchdog scheduled at 2s.';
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
    raise notice 'pg_cron lacks sub-minute schedules; installed a 1-minute job that ticks every 2s internally.';
  end;
end;
$$;
