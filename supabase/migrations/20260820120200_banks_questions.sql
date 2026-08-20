-- ============================================================================
-- 0003 — Question banks, immutable versions, questions, options
-- PRD §5.4, §9.2, §11
--
-- Students hold NO privileges on questions or question_options (§3.7). Column
-- hiding is structural: is_correct lives on a table students cannot read at
-- all, and question content reaches phones only via get_active_question().
-- ============================================================================

create table public.question_banks (
  id                    uuid primary key default public.uuid_generate_v7(),
  course_id             uuid not null references public.courses(id) on delete cascade,
  title                 text not null,
  default_time_limit_ms integer not null default 45000
                          check (default_time_limit_ms between 5000 and 300000),
  default_base_points   integer not null default 1000
                          check (default_base_points between 0 and 2000),
  speed_weight          numeric(3, 2) not null default 0.50
                          check (speed_weight >= 0 and speed_weight <= 1),
  latency_grace_ms      integer not null default 300
                          check (latency_grace_ms between 0 and 5000),
  created_at            timestamptz not null default now(),
  deleted_at            timestamptz
);

create index question_banks_course_idx on public.question_banks (course_id);

-- Publishing creates an immutable version; a quiz binds to a version, never to
-- the mutable bank (§9.2). version_no 0 is the working draft.
create table public.bank_versions (
  id           uuid primary key default public.uuid_generate_v7(),
  bank_id      uuid not null references public.question_banks(id) on delete cascade,
  version_no   integer not null check (version_no >= 0),
  is_published boolean not null default false,
  published_at timestamptz,
  published_by uuid,
  created_at   timestamptz not null default now(),
  unique (bank_id, version_no),
  constraint bank_versions_published_coherent
    check ((is_published and published_at is not null) or (not is_published))
);

create index bank_versions_bank_idx on public.bank_versions (bank_id, version_no desc);

create table public.questions (
  id              uuid primary key default public.uuid_generate_v7(),
  bank_version_id uuid not null references public.bank_versions(id) on delete cascade,
  order_index     integer not null check (order_index >= 0),
  text_md         text not null check (length(btrim(text_md)) > 0),
  time_limit_ms   integer check (time_limit_ms between 5000 and 300000),
  base_points     integer check (base_points between 0 and 2000),
  unique (bank_version_id, order_index)
);

create table public.question_options (
  id          uuid primary key default public.uuid_generate_v7(),
  question_id uuid not null references public.questions(id) on delete cascade,
  order_index integer not null check (order_index >= 0),
  text_md     text not null check (length(btrim(text_md)) > 0),
  is_correct  boolean not null default false,
  unique (question_id, order_index)
);

create index question_options_question_idx on public.question_options (question_id);

-- ----------------------------------------------------------------------------
-- §5.4 — exactly one correct option per question.
--
-- The PRD writes this as `CHECK: exactly one is_correct per question`, which no
-- row-level CHECK can express. It decomposes into two halves:
--
--   at most one   — a partial unique index, cheap and always true, so a second
--                   correct option can never exist even mid-transaction.
--   exactly one   — a DEFERRED constraint trigger, so an author can legitimately
--                   move the correct flag from option A to option B inside one
--                   transaction without tripping over an intermediate state.
--
-- Publish-time validation (§9.2) checks the same invariant again before a
-- version becomes immutable, which is what test 30 exercises.
-- ----------------------------------------------------------------------------
create unique index question_options_single_correct_idx
  on public.question_options (question_id)
  where is_correct;

create or replace function public.assert_exactly_one_correct()
returns trigger
language plpgsql
as $$
declare
  v_question_id uuid := coalesce(new.question_id, old.question_id);
  v_correct     integer;
begin
  -- The question may have been deleted, cascading to its options. Nothing to
  -- assert about a question that no longer exists.
  if not exists (select 1 from public.questions where id = v_question_id) then
    return null;
  end if;

  select count(*) into v_correct
    from public.question_options
   where question_id = v_question_id and is_correct;

  if v_correct <> 1 then
    raise exception
      'ERR_SINGLE_CORRECT: question % has % correct options, expected exactly 1',
      v_question_id, v_correct
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

create constraint trigger question_options_exactly_one_correct
  after insert or update or delete on public.question_options
  deferrable initially deferred
  for each row execute function public.assert_exactly_one_correct();

-- A published version is immutable. Blocking the writes in the database means
-- "editing a bank next semester cannot corrupt this semester's analytics" is a
-- guarantee rather than a convention.
create or replace function public.reject_published_version_edit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version_id uuid;
  v_published  boolean;
begin
  v_version_id := case tg_table_name
    when 'questions' then coalesce(new.bank_version_id, old.bank_version_id)
    else (select q.bank_version_id
            from public.questions q
           where q.id = coalesce(new.question_id, old.question_id))
  end;

  if v_version_id is null then
    return coalesce(new, old);
  end if;

  select is_published into v_published
    from public.bank_versions where id = v_version_id;

  if v_published then
    raise exception 'ERR_VERSION_IMMUTABLE: bank version % is published', v_version_id
      using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end;
$$;

create trigger questions_immutable_when_published
  before insert or update or delete on public.questions
  for each row execute function public.reject_published_version_edit();

create trigger question_options_immutable_when_published
  before insert or update or delete on public.question_options
  for each row execute function public.reject_published_version_edit();

-- Bank access log — backs "the bank detail view lists every member who has had
-- access, with dates" (§3.2, cross-semester exposure caution).
create table public.bank_access_log (
  id          uuid primary key default public.uuid_generate_v7(),
  bank_id     uuid not null references public.question_banks(id) on delete cascade,
  member_email text not null,
  role        text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (bank_id, member_email)
);
