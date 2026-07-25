ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS rdap_last_status text,
  ADD COLUMN IF NOT EXISTS rdap_last_error text,
  ADD COLUMN IF NOT EXISTS rdap_last_attempt_at timestamptz;