
CREATE TABLE public.domain_category_defs (
  key text PRIMARY KEY,
  label text NOT NULL,
  icon_key text NOT NULL,
  hue int NOT NULL DEFAULT 210,
  saturation int NOT NULL DEFAULT 55,
  font_key text NOT NULL DEFAULT 'sans-black',
  keywords text[] NOT NULL DEFAULT '{}',
  sort_order int NOT NULL DEFAULT 100,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.domain_category_defs TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.domain_category_defs TO authenticated;
GRANT ALL ON public.domain_category_defs TO service_role;

ALTER TABLE public.domain_category_defs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can view enabled category defs"
  ON public.domain_category_defs FOR SELECT
  USING (enabled = true OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins manage category defs"
  ON public.domain_category_defs FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER update_domain_category_defs_updated_at
  BEFORE UPDATE ON public.domain_category_defs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
