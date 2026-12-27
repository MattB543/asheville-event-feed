-- Participants retain read access to their own data. Writes go through the app.
BEGIN;
SET LOCAL lock_timeout = '3s';
REVOKE ALL ON public.matching_profiles, public.matching_answers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.matching_profiles, public.matching_answers TO authenticated;
DO $check$
DECLARE
  tbl regclass;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['public.matching_profiles'::regclass,'public.matching_answers'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = tbl)
      OR NOT has_table_privilege('authenticated',tbl,'SELECT')
      OR has_any_column_privilege('anon',tbl,'SELECT, INSERT, UPDATE')
      OR has_any_column_privilege('authenticated',tbl,'INSERT, UPDATE')
      OR has_table_privilege('authenticated',tbl,'DELETE, TRUNCATE')
      OR has_table_privilege('anon',tbl,'DELETE, TRUNCATE') THEN
      RAISE EXCEPTION 'Unexpected matching permissions for %', tbl;
    END IF;
  END LOOP;
END
$check$;
COMMIT;
