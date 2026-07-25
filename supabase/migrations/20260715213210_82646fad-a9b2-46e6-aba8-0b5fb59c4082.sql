
ALTER TABLE public.affiliate_postback_logs
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_affiliate_postback_ok_key
  ON public.affiliate_postback_logs (idempotency_key)
  WHERE status = 'ok' AND idempotency_key IS NOT NULL;
