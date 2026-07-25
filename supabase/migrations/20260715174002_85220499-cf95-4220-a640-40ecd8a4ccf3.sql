ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS registered_at_source text,
  ADD COLUMN IF NOT EXISTS registered_at_fetched_at timestamptz;