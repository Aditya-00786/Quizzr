-- ---------------------------------------------------------------------------
-- Display names become the full roster name.
--
-- §8.4 specified "first name + last initial". The privacy argument for it holds;
-- the recognisability argument does not survive real names here:
--
--   'J K Sahoo'    -> 'J S.'      the given-name initials are discarded
--   'Aarav Sharma' -> 'Aarav S.'  is also Aarav Singh, Aarav Sahoo, Aarav Shah
--
-- In a cohort of sixty drawn from a common set of given names and surname
-- initials, that collision is likely rather than unlucky — and a board where a
-- student cannot tell which row is theirs fails at the only thing it is for.
--
-- The derivation itself changed in core/roster.ts, which covers every roster row
-- written from now on. This backfills the rows already stored.
--
-- Deliberately narrow: it only rewrites a display_name that still equals what
-- the OLD rule would have produced from the student's name. Anything else was
-- set by some other means, and silently overwriting it is not this migration's
-- business. The notice at the end reports whether any were skipped, so a
-- surprise is visible rather than assumed away.
-- ---------------------------------------------------------------------------

-- The old rule, reproduced so rows can be recognised as derived rather than set.
create or replace function public.legacy_public_display_name(p_full_name text)
returns text
language sql
immutable
set search_path = pg_temp
as $$
  select case
    when coalesce(btrim(p_full_name), '') = '' then ''
    when array_length(regexp_split_to_array(btrim(p_full_name), '\s+'), 1) = 1
      then (regexp_split_to_array(btrim(p_full_name), '\s+'))[1]
    else (regexp_split_to_array(btrim(p_full_name), '\s+'))[1] || ' ' ||
         upper(left(
           (regexp_split_to_array(btrim(p_full_name), '\s+'))[
             array_length(regexp_split_to_array(btrim(p_full_name), '\s+'), 1)
           ], 1)) || '.'
  end
$$;

do $$
declare
  v_roster_updated  integer;
  v_roster_skipped  integer;
  v_parts_updated   integer;
begin
  -- 1. The roster, which is the source every later copy is taken from.
  update public.roster r
     set display_name = regexp_replace(btrim(r.student_name), '\s+', ' ', 'g')
   where r.display_name = public.legacy_public_display_name(r.student_name)
     and r.display_name <> regexp_replace(btrim(r.student_name), '\s+', ' ', 'g');
  get diagnostics v_roster_updated = row_count;

  select count(*) into v_roster_skipped
    from public.roster r
   where r.display_name <> public.legacy_public_display_name(r.student_name)
     and r.display_name <> regexp_replace(btrim(r.student_name), '\s+', ' ', 'g');

  -- 2. session_participants carries a copy taken at join time, and it is what
  -- the live board and every past leaderboard actually render. Without this the
  -- boards keep the abbreviations for every session already run.
  update public.session_participants sp
     set display_name = r.display_name
    from public.roster r
   where r.id = sp.student_id
     and sp.display_name <> r.display_name
     and sp.display_name = public.legacy_public_display_name(r.student_name);
  get diagnostics v_parts_updated = row_count;

  raise notice 'display names: % roster rows and % session rows now show the full name',
    v_roster_updated, v_parts_updated;

  if v_roster_skipped > 0 then
    raise notice
      '% roster rows were left alone because their display_name matched neither the old rule nor the full name — inspect them if that is unexpected',
      v_roster_skipped;
  end if;
end;
$$;

-- Kept rather than dropped: a later backfill, or anyone auditing why a name
-- changed, needs to be able to reproduce the old value.
comment on function public.legacy_public_display_name(text) is
  'The pre-2026-08-22 display rule (first name + last initial). Retained so a '
  'stored display_name can be recognised as machine-derived rather than set by '
  'hand. Not used by the application.';
