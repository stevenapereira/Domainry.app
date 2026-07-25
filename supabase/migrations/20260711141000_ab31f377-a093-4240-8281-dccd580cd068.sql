
ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_premium boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS premium_price_usd integer,
  ADD COLUMN IF NOT EXISTS availability_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS taken_at timestamptz;

CREATE INDEX IF NOT EXISTS dropped_domains_availability_check_idx
  ON public.dropped_domains (availability_checked_at NULLS FIRST)
  WHERE status = 'approved';
