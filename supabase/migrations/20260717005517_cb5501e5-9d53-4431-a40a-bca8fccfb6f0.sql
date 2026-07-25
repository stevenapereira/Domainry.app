ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS listings_seller_idempotency_key_uidx
  ON public.listings (seller_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;