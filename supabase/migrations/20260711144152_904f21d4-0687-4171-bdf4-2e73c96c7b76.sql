
CREATE TABLE public.dropped_domain_checks (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  domain TEXT NOT NULL,
  is_available BOOLEAN,
  is_premium BOOLEAN,
  premium_price_usd INTEGER,
  source TEXT NOT NULL DEFAULT 'rdap',
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ddc_domain_checked ON public.dropped_domain_checks (domain, checked_at DESC);

GRANT SELECT ON public.dropped_domain_checks TO anon, authenticated;
GRANT ALL ON public.dropped_domain_checks TO service_role;

ALTER TABLE public.dropped_domain_checks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read drop check history"
  ON public.dropped_domain_checks FOR SELECT
  USING (true);
