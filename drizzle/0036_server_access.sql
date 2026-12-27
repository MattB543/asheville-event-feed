-- Hosted Supabase. Event reads and curator writes use the server's Drizzle
-- connection. Keep client access to public data through the app's endpoints.
BEGIN;
SET LOCAL lock_timeout = '3s';

REVOKE SELECT ON public.events FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE ON public.curator_profiles FROM PUBLIC, anon, authenticated;

-- Also catch inherited permissions and future edits that leave a column grant.
DO $check$
DECLARE
  client name;
  field name;
BEGIN
  FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_column_privilege(client, 'public.events', 'score_override', 'SELECT') THEN
      RAISE EXCEPTION 'Unexpected override read access for %', client;
    END IF;
    FOREACH field IN ARRAY ARRAY['is_verified','verified_at','verified_by'] LOOP
      IF has_column_privilege(client, 'public.curator_profiles', field, 'INSERT, UPDATE') THEN
        RAISE EXCEPTION 'Unexpected verification write access for %', client;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT FROM pg_class
    WHERE oid IN ('public.events'::regclass,'public.curator_profiles'::regclass)
    AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'RLS must remain enabled';
  END IF;
END
$check$;
COMMIT;
