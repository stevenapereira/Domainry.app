
ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS valuation_auction integer,
  ADD COLUMN IF NOT EXISTS valuation_marketplace integer,
  ADD COLUMN IF NOT EXISTS valuation_brokerage integer,
  ADD COLUMN IF NOT EXISTS valuation_updated_at timestamptz;
