
CREATE TABLE IF NOT EXISTS public.seo_overrides (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('route','listing')),
  key TEXT NOT NULL,
  title TEXT,
  description TEXT,
  og_title TEXT,
  og_description TEXT,
  og_image TEXT,
  canonical_url TEXT,
  keywords TEXT,
  h1 TEXT,
  intro_md TEXT,
  faq_json JSONB,
  noindex BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (scope, key)
);

GRANT SELECT ON public.seo_overrides TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.seo_overrides TO authenticated;
GRANT ALL ON public.seo_overrides TO service_role;

ALTER TABLE public.seo_overrides ENABLE ROW LEVEL SECURITY;

CREATE POLICY "seo_overrides public read"
  ON public.seo_overrides FOR SELECT
  USING (true);

CREATE POLICY "seo_overrides admin write"
  ON public.seo_overrides FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));

CREATE OR REPLACE FUNCTION public.seo_overrides_touch()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seo_overrides_touch ON public.seo_overrides;
CREATE TRIGGER seo_overrides_touch
  BEFORE UPDATE ON public.seo_overrides
  FOR EACH ROW EXECUTE FUNCTION public.seo_overrides_touch();

CREATE INDEX IF NOT EXISTS seo_overrides_scope_key_idx ON public.seo_overrides (scope, key);

-- Seed defaults tuned for target queries "domain drops" and "domains let go"
INSERT INTO public.seo_overrides (scope, key, title, description, og_title, og_description, keywords, h1, intro_md)
VALUES
  ('route','/drops',
    'Domain drops — domains let go today | Domainry',
    'The freshest domain drops on the web. Browse domains let go by their previous owners today — short, clean, brandable .com, .io, .ai and .co names with valuations, quality scores and daily updates.',
    'Domain drops & domains let go — Domainry',
    'Curated daily list of domain drops. See the best domains let go right now, with valuations, quality scores and one-click registration.',
    'domain drops, domains let go, dropped domains, expiring domains, deleted domains, expired domain names, domain drop list, catch drops',
    'Domain drops — the best domains let go today',
    'Every day thousands of domains are **let go** by their previous owners. Domainry surfaces the freshest **domain drops** — short, brandable .com, .io, .ai and .co names — with valuations, quality scores and one-click hand-off to a partner registrar so you can catch the name before someone else does.'
  ),
  ('route','/auctions',
    'Live domain auctions — bid on premium names | Domainry',
    'Watch live countdowns and bid on premium domain names in Domainry''s auction hall. New lots every week with transparent bid history and secure escrow-style transfer.',
    'Live domain auctions on Domainry',
    'Live domain auctions with countdown timers, bid history and transparent pricing.',
    'domain auctions, buy domain, bid on domain, premium domain names, domain marketplace',
    'The auction hall — live domain auctions',
    NULL
  )
ON CONFLICT (scope, key) DO NOTHING;
