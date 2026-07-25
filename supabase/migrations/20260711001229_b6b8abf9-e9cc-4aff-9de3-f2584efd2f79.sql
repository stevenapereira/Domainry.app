
CREATE TABLE public.site_content (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.site_content TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_content TO authenticated;
GRANT ALL ON public.site_content TO service_role;
ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Site content is public" ON public.site_content FOR SELECT USING (true);
CREATE POLICY "Admins can insert site content" ON public.site_content FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update site content" ON public.site_content FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can delete site content" ON public.site_content FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.site_content (key, value) VALUES
('homepage_hero', jsonb_build_object(
  'eyebrow', 'Est. 2026 · The private domain vault',
  'title', 'Where premium domains change',
  'title_italic', 'hands.',
  'subheading', 'Buy outright, lease monthly, or place a bid on the internet''s most coveted addresses. List your own inventory and reach serious buyers.',
  'primary_cta_label', 'Browse the vault',
  'primary_cta_href', '/browse',
  'secondary_cta_label', 'List a domain',
  'secondary_cta_href', '/pricing'
));
