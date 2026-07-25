
ALTER TABLE public.homepage_banner_slots
  ADD COLUMN IF NOT EXISTS listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS account_name text,
  ADD COLUMN IF NOT EXISTS account_number text;

CREATE INDEX IF NOT EXISTS homepage_banner_slots_listing_id_idx
  ON public.homepage_banner_slots (listing_id);
