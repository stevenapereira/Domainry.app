ALTER TABLE public.drop_source_runs
  ADD COLUMN IF NOT EXISTS auto_approved integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pending_after integer NOT NULL DEFAULT 0;