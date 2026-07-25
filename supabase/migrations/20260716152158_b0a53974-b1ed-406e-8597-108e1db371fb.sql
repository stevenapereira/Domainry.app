CREATE TABLE public.drop_favorites (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  domain TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE (user_id, domain)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.drop_favorites TO authenticated;
GRANT ALL ON public.drop_favorites TO service_role;
ALTER TABLE public.drop_favorites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users manage own drop favorites" ON public.drop_favorites
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE INDEX drop_favorites_user_idx ON public.drop_favorites(user_id);
CREATE INDEX drop_favorites_domain_idx ON public.drop_favorites(domain);