-- CI / post-deploy guard for PRD §12 and the risk register entry
-- "Realtime accidentally enabled on answers — Critical, leaks the answer key".
--
-- Every row must report ok = true. Any other table appearing in the
-- supabase_realtime publication is a defect, not a preference.
select table_name, ok from public.assert_realtime_scope() order by ok, table_name;

-- Students must hold no readable path to the answer key. Both of these must
-- return zero rows for a student JWT; run them through the API with a student
-- token, not here as postgres (which bypasses RLS by design).
select 'reminder' as note,
       'run tests 1-12 as a student JWT via the REST API, not as postgres' as how;
