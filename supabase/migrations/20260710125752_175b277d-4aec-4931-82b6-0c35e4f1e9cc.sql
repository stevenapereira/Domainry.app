
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS platform_fee numeric(12,2),
  ADD COLUMN IF NOT EXISTS seller_net numeric(12,2),
  ADD COLUMN IF NOT EXISTS rent_credit_applied numeric(12,2) DEFAULT 0;

ALTER TABLE public.rentals
  ADD COLUMN IF NOT EXISTS platform_fee numeric(12,2),
  ADD COLUMN IF NOT EXISTS seller_net numeric(12,2),
  ADD COLUMN IF NOT EXISTS grace_until timestamptz,
  ADD COLUMN IF NOT EXISTS total_paid numeric(12,2) NOT NULL DEFAULT 0;

-- Scheduled relist for rentals past grace
CREATE OR REPLACE FUNCTION public.relist_expired_grace_rentals()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.listings l
     SET status = 'active'
   WHERE l.id IN (
     SELECT r.listing_id FROM public.rentals r
      WHERE r.status IN ('canceled','ended','past_due')
        AND r.grace_until IS NOT NULL
        AND r.grace_until <= now()
   )
   AND l.status = 'rented';
END;
$$;

-- Schedule via pg_cron (hourly). Safe if pg_cron extension already exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('relist-expired-grace-rentals') WHERE EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'relist-expired-grace-rentals'
    );
    PERFORM cron.schedule('relist-expired-grace-rentals', '0 * * * *', $cron$SELECT public.relist_expired_grace_rentals();$cron$);
  END IF;
END $$;
