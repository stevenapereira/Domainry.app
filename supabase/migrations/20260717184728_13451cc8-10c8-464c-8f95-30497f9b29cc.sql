
CREATE TABLE public.page_visibility (
  page_slug text NOT NULL,
  section_key text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  placeholder_title text,
  placeholder_message text,
  placeholder_graphic text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (page_slug, section_key)
);

GRANT SELECT ON public.page_visibility TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.page_visibility TO authenticated;
GRANT ALL ON public.page_visibility TO service_role;

ALTER TABLE public.page_visibility ENABLE ROW LEVEL SECURITY;

CREATE POLICY "page_visibility public read"
  ON public.page_visibility FOR SELECT
  USING (true);

CREATE POLICY "page_visibility admin write"
  ON public.page_visibility FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.marketing_pages (slug, title, body, published)
VALUES ('drops', 'Dropped domains', '', false)
ON CONFLICT (slug) DO NOTHING;
