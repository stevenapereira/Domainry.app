-- The "viewable by everyone" policy (USING true) OR'd with the slug policy
-- made all rows publicly readable, defeating slug gating. Drop it and add an
-- explicit owner SELECT so authenticated users can still read their own row.

DROP POLICY IF EXISTS "Profiles are viewable by everyone" ON public.profiles;

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);
