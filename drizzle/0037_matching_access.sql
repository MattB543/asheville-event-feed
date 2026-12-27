-- Only the server handles intake. Participants retain read access to their own data.
REVOKE INSERT, UPDATE ON public.matching_profiles, public.matching_answers
  FROM PUBLIC, anon, authenticated;
