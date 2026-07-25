CREATE TABLE public.path_redirects (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  from_path TEXT NOT NULL UNIQUE,
  to_path TEXT NOT NULL,
  code SMALLINT NOT NULL DEFAULT 301 CHECK (code IN (301, 302, 307, 308)),
  note TEXT,
  hit_count BIGINT NOT NULL DEFAULT 0,
  last_hit_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.path_redirects TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.path_redirects TO authenticated;
GRANT ALL ON public.path_redirects TO service_role;

ALTER TABLE public.path_redirects ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read redirects"
  ON public.path_redirects FOR SELECT
  USING (true);

CREATE POLICY "Admins can insert redirects"
  ON public.path_redirects FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update redirects"
  ON public.path_redirects FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete redirects"
  ON public.path_redirects FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX path_redirects_from_path_idx ON public.path_redirects (from_path);

CREATE TRIGGER update_path_redirects_updated_at
  BEFORE UPDATE ON public.path_redirects
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Normalize from_path (leading slash, no trailing slash, lowercase host-agnostic path)
CREATE OR REPLACE FUNCTION public.normalize_redirect_path()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.from_path IS NULL OR length(trim(NEW.from_path)) = 0 THEN
    RAISE EXCEPTION 'from_path required';
  END IF;
  NEW.from_path := regexp_replace(trim(NEW.from_path), '^https?://[^/]+', '');
  IF left(NEW.from_path, 1) <> '/' THEN
    NEW.from_path := '/' || NEW.from_path;
  END IF;
  IF length(NEW.from_path) > 1 AND right(NEW.from_path, 1) = '/' THEN
    NEW.from_path := rtrim(NEW.from_path, '/');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER path_redirects_normalize_biu
  BEFORE INSERT OR UPDATE ON public.path_redirects
  FOR EACH ROW EXECUTE FUNCTION public.normalize_redirect_path();

-- Increment hit counter atomically (callable by the anon 404 handler)
CREATE OR REPLACE FUNCTION public.bump_redirect_hit(_from_path TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.path_redirects
     SET hit_count = hit_count + 1,
         last_hit_at = now()
   WHERE from_path = _from_path;
$$;

GRANT EXECUTE ON FUNCTION public.bump_redirect_hit(TEXT) TO anon, authenticated;