-- ============================================================================
-- 0005 — Course standings and published snapshots
-- PRD §6.4, §7.4, §11
--
-- Materialised, recomputed on session end, void, delete or settings change —
-- never computed in the client (§11).
-- ============================================================================

create table public.course_standings (
  course_id         uuid not null references public.courses(id) on delete cascade,
  student_id        uuid not null references public.roster(id) on delete cascade,
  quizzes_eligible  integer not null default 0,
  quizzes_attended  integer not null default 0,
  quizzes_dropped   integer not null default 0,
  dropped_quiz_ids  uuid[] not null default '{}',
  cum_correct       integer not null default 0,
  cum_points        integer not null default 0,
  mean_rank         numeric(8, 3),
  standing          integer,
  -- The accuracy-only shadow ranking of §6.5. If the cutoff is identical under
  -- both rankings you can award with confidence; if it differs, you can see
  -- exactly who is affected.
  accuracy_only_rank integer,
  computed_at       timestamptz not null default now(),
  primary key (course_id, student_id)
);

create index course_standings_standing_idx on public.course_standings (course_id, standing);

-- `on_publish` visibility writes an immutable snapshot, not just a flag, so a
-- later void does not silently alter what students already saw (§7.4).
create table public.standings_snapshots (
  id           uuid primary key default public.uuid_generate_v7(),
  course_id    uuid not null references public.courses(id) on delete cascade,
  published_at timestamptz not null default now(),
  published_by uuid,
  payload      jsonb not null
);

create index standings_snapshots_course_idx
  on public.standings_snapshots (course_id, published_at desc);
