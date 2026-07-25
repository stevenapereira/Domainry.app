ALTER TABLE public.favorites
  ADD COLUMN IF NOT EXISTS notify_availability boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_price boolean NOT NULL DEFAULT true;