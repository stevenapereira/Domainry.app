
CREATE TABLE public.seo_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id uuid NOT NULL,
  domain text NOT NULL,
  listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  stripe_session_id text UNIQUE,
  price_cents integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'usd',
  teaser jsonb NOT NULL DEFAULT '{}'::jsonb,
  full_report jsonb NOT NULL DEFAULT '{}'::jsonb,
  source text NOT NULL DEFAULT 'sample',
  purchased_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX seo_reports_buyer_idx ON public.seo_reports(buyer_id);
CREATE INDEX seo_reports_domain_idx ON public.seo_reports(lower(domain));

GRANT SELECT ON public.seo_reports TO authenticated;
GRANT ALL ON public.seo_reports TO service_role;
ALTER TABLE public.seo_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Buyers read own seo reports"
  ON public.seo_reports FOR SELECT TO authenticated
  USING (buyer_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

INSERT INTO public.platform_settings (key, value)
  VALUES ('seo_report_price_cents', to_jsonb(900))
  ON CONFLICT (key) DO NOTHING;
