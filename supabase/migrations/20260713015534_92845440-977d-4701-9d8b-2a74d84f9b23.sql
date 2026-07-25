
CREATE TABLE public.domain_valuation_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dropped_domain_id uuid REFERENCES public.dropped_domains(id) ON DELETE CASCADE,
  domain text NOT NULL,
  valuation_auction integer,
  valuation_marketplace integer,
  valuation_brokerage integer,
  source text NOT NULL DEFAULT 'humbleworth',
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_dvh_domain_recorded ON public.domain_valuation_history (domain, recorded_at DESC);
CREATE INDEX idx_dvh_dropped_domain ON public.domain_valuation_history (dropped_domain_id, recorded_at DESC);

GRANT SELECT ON public.domain_valuation_history TO anon, authenticated;
GRANT ALL ON public.domain_valuation_history TO service_role;

ALTER TABLE public.domain_valuation_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read valuation history"
  ON public.domain_valuation_history FOR SELECT
  USING (true);
