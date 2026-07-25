
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS moderation_notes text,
  ADD COLUMN IF NOT EXISTS moderation_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS moderation_reviewed_by uuid REFERENCES auth.users(id);

CREATE INDEX IF NOT EXISTS listings_pending_moderation_idx
  ON public.listings (pending_moderation, moderation_score DESC)
  WHERE pending_moderation = true;
