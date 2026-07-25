ALTER TABLE public.profiles ADD COLUMN slug text;
CREATE UNIQUE INDEX profiles_slug_unique ON public.profiles (slug) WHERE slug IS NOT NULL;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

UPDATE public.profiles SET slug = 'stevie-p' WHERE id = '9e76efa0-89b4-498e-bed3-b170e46cbfb3';

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Profiles are public by slug"
ON public.profiles FOR SELECT
TO anon, authenticated
USING (slug IS NOT NULL);

CREATE POLICY "Users can update their own profile"
ON public.profiles FOR UPDATE
TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);