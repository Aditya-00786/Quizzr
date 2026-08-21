-- ============================================================================
-- 0022 — prune_course_standings, and why a URL is the wrong place for a list
-- PRD §13 (400 students per session, 10 sections per course)
--
-- Found by the Phase 5 load test at 400 students:
--   loadStandings.history: URI too long
--
-- writeStandings deleted stale rows with
--   .not('student_id', 'in', '(<400 uuids>)')
-- and loadStandingsInputs read section history with
--   .in('roster_id', [<400 uuids>])
-- Both put ~15 KB of identifiers into a query string, which PostgREST answers
-- with 414 well before the PRD's stated scale. At 60 students it worked, which
-- is exactly why a pilot-sized test would have missed it.
--
-- The history read is fixed in TypeScript with an inner join. The stale-row
-- delete is fixed HERE, because the database can work out what is stale without
-- being told: a standing is stale when its student is no longer on the roster.
-- That also puts the definition of "stale" in one place instead of relying on
-- the caller to pass a correct keep-list.
-- ============================================================================

create or replace function public.prune_course_standings(p_course_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from public.course_standings cs
   where cs.course_id = p_course_id
     and not exists (
       select 1 from public.roster r
        where r.id = cs.student_id
          and r.course_id = p_course_id
          and r.removed_at is null
     );

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Called only by recompute_standings under the service role.
revoke all on function public.prune_course_standings(uuid) from anon, authenticated;

comment on function public.prune_course_standings(uuid) is
  'Drops standings for students no longer on the roster. Avoids sending an id list through a URL (PRD §13 scale).';

-- ----------------------------------------------------------------------------
-- Prove it removes exactly the stale row and nothing else.
-- ----------------------------------------------------------------------------
do $$
declare
  v_course uuid; v_section uuid; v_keep uuid; v_drop uuid; v_pruned integer;
begin
  insert into public.courses (course_code, course_name)
  values ('__prune_probe__', 'probe') returning id into v_course;
  insert into public.course_settings (course_id) values (v_course);
  insert into public.sections (course_id, name) values (v_course, 'A') returning id into v_section;

  insert into public.roster (course_id, section_id, student_name, email, display_name, added_via)
  values (v_course, v_section, 'Keep', 'prune.keep@goa.bits-pilani.ac.in', 'Keep', 'csv')
  returning id into v_keep;
  insert into public.roster (course_id, section_id, student_name, email, display_name, added_via)
  values (v_course, v_section, 'Drop', 'prune.drop@goa.bits-pilani.ac.in', 'Drop', 'csv')
  returning id into v_drop;

  insert into public.course_standings (course_id, student_id) values (v_course, v_keep), (v_course, v_drop);

  -- Removing a student is a soft flag; their historical answers stay, but their
  -- standing should not (§9.1).
  update public.roster set removed_at = now() where id = v_drop;

  v_pruned := public.prune_course_standings(v_course);
  assert v_pruned = 1, format('expected to prune 1 row, pruned %s', v_pruned);
  assert exists (select 1 from public.course_standings where student_id = v_keep),
    'the active student''s standing was removed';
  assert not exists (select 1 from public.course_standings where student_id = v_drop),
    'the removed student''s standing survived';

  delete from public.courses where id = v_course;
  raise notice 'prune_course_standings keeps active students and drops removed ones';
end;
$$;
