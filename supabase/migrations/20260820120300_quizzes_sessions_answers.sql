-- ============================================================================
-- 0004 — Quizzes, sessions, per-session questions, participants, answers
-- PRD §4, §5, §7.2, §11
--
-- The quiz is the graded unit; a session is one section's delivery of it
-- (§1). Everything downstream of standings depends on that distinction.
-- ============================================================================

create table public.quizzes (
  id                      uuid primary key default public.uuid_generate_v7(),
  course_id               uuid not null references public.courses(id) on delete cascade,
  title                   text not null,
  bank_version_id         uuid not null references public.bank_versions(id),
  scheduled_for           timestamptz,
  counts_toward_standings boolean not null default true,
  state                   text not null default 'planned'
                            check (state in ('planned', 'in_progress', 'complete')),
  created_at              timestamptz not null default now(),
  deleted_at              timestamptz,
  deleted_by              uuid,
  delete_reason           text
);

create index quizzes_course_idx on public.quizzes (course_id, scheduled_for);

-- ----------------------------------------------------------------------------
-- Sessions. One row per (quiz, section) — the server-authoritative state
-- machine lives on this row, and it is the ONLY row students subscribe to
-- (§12). Nothing secret may ever be added to it: reveal_payload is written
-- only on entry to SHOWING_STATS, after the question has closed.
-- ----------------------------------------------------------------------------
create table public.sessions (
  id                     uuid primary key default public.uuid_generate_v7(),
  quiz_id                uuid not null references public.quizzes(id) on delete cascade,
  section_id             uuid not null references public.sections(id),
  join_code              text not null unique
                           check (join_code ~ '^[A-Z0-9]{6}$'),
  state                  text not null default 'LOBBY'
                           check (state in ('LOBBY', 'QUESTION_ACTIVE', 'SHOWING_STATS',
                                            'TRANSITION_COUNTDOWN', 'LEADERBOARD',
                                            'PAUSED', 'ENDED', 'ABANDONED')),
  -- The state PAUSED was entered from, so resume returns to the right screen.
  paused_from_state      text check (paused_from_state in ('QUESTION_ACTIVE', 'SHOWING_STATS',
                                                            'TRANSITION_COUNTDOWN', 'LEADERBOARD')),
  current_question_id    uuid references public.questions(id),
  current_index          integer,
  question_started_at    timestamptz,
  deadline_at            timestamptz,
  next_question_start_at timestamptz,
  paused_at              timestamptz,
  paused_ms_total        integer not null default 0 check (paused_ms_total >= 0),
  -- Paused time attributable to the CURRENT question only. §6.1 subtracts
  -- paused_ms from elapsed for that question; a session-lifetime total would
  -- over-credit every question after the first pause.
  paused_ms_current_question integer not null default 0
                           check (paused_ms_current_question >= 0),
  reveal_payload         jsonb,
  started_at             timestamptz,
  ended_at               timestamptz,
  last_activity_at       timestamptz not null default now(),
  deleted_at             timestamptz,
  deleted_by             uuid,
  delete_reason          text,
  unique (quiz_id, section_id)
);

create index sessions_join_code_idx on public.sessions (join_code);
create index sessions_quiz_section_idx on public.sessions (quiz_id, section_id);
create index sessions_live_idx on public.sessions (section_id)
  where state not in ('ENDED', 'ABANDONED');

-- ----------------------------------------------------------------------------
-- Per-session question rows. `snapshot` freezes wording, time limit and base
-- points at delivery, so editing a bank next semester cannot corrupt this
-- semester's analytics (§11).
-- ----------------------------------------------------------------------------
create table public.session_questions (
  session_id     uuid not null references public.sessions(id) on delete cascade,
  question_id    uuid not null references public.questions(id),
  order_index    integer not null check (order_index >= 0),
  snapshot       jsonb not null,
  started_at     timestamptz,
  closed_at      timestamptz,
  answered_count integer not null default 0 check (answered_count >= 0),
  -- Set by the all-answered trigger (§4.3). A trigger must NOT perform the
  -- transition itself — advance_session is the only transition authority — so
  -- it raises a flag that the runner's client and the watchdog both act on.
  close_requested_at timestamptz,
  voided_at      timestamptz,
  voided_by      uuid,
  void_reason    text,
  primary key (session_id, question_id),
  unique (session_id, order_index),
  constraint void_requires_reason
    check ((voided_at is null) = (void_reason is null))
);

-- ----------------------------------------------------------------------------
-- Participants. display_name is the public form (first name + last initial,
-- §8.4); the roster name stays authoritative in analytics and exports.
-- ----------------------------------------------------------------------------
create table public.session_participants (
  session_id    uuid not null references public.sessions(id) on delete cascade,
  student_id    uuid not null references public.roster(id),
  display_name  text not null,
  joined_at     timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  late_join     boolean not null default false,
  correct_count integer not null default 0,
  total_points  integer not null default 0,
  total_time_ms integer not null default 0,
  session_rank  integer,
  session_marks numeric(6, 2),
  primary key (session_id, student_id)
);

create index session_participants_rank_idx
  on public.session_participants (session_id, total_points desc, total_time_ms asc);

-- ----------------------------------------------------------------------------
-- Answers. First write wins, enforced by the unique key (§5.3 step 4).
--
-- is_correct, elapsed_ms and points_awarded are written ONLY by
-- advance_session / recompute_standings, never at submit time (§11) — which is
-- also why submit_answer can return `accepted` without leaking correctness.
-- There is deliberately NO UPDATE and NO DELETE policy for students (§3.7).
-- ----------------------------------------------------------------------------
create table public.answers (
  id                 uuid primary key default public.uuid_generate_v7(),
  session_id         uuid not null references public.sessions(id) on delete cascade,
  question_id        uuid not null references public.questions(id),
  student_id         uuid not null references public.roster(id),
  option_id          uuid not null references public.question_options(id),
  server_received_at timestamptz not null default now(),
  elapsed_ms         integer,
  is_correct         boolean,
  points_awarded     integer,
  scored_at          timestamptz,
  unique (session_id, question_id, student_id)
);

create index answers_session_question_idx on public.answers (session_id, question_id);
create index answers_session_student_idx on public.answers (session_id, student_id);

-- Staff-only progress row, maintained by a debounced trigger (§12). Keeping the
-- answered count here is what holds per-question fan-out under 1,000 messages
-- at N=300 instead of the ~90,000 a per-answer broadcast would produce.
create table public.session_progress (
  session_id     uuid primary key references public.sessions(id) on delete cascade,
  answered_count integer not null default 0,
  participants   integer not null default 0,
  updated_at     timestamptz not null default now()
);
