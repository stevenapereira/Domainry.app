
-- Add live metric counters to homepage_banner_slots
ALTER TABLE public.homepage_banner_slots
  ADD COLUMN IF NOT EXISTS impressions bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicks bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seconds_shown bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_shown_at timestamptz;

-- History table: archive of slots after their window ends
CREATE TABLE IF NOT EXISTS public.homepage_banner_slots_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid,
  domain text NOT NULL,
  label_price numeric,
  currency text,
  label_kind text,
  cta_url text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  is_paid boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual',
  logo_url text,
  brand_color text,
  duration_days integer,
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  seconds_shown bigint NOT NULL DEFAULT 0,
  ctr numeric GENERATED ALWAYS AS (
    CASE WHEN impressions > 0 THEN (clicks::numeric / impressions::numeric) ELSE 0 END
  ) STORED,
  account_name text,
  account_number text,
  created_by uuid,
  archived_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.homepage_banner_slots_history TO authenticated;
GRANT ALL ON public.homepage_banner_slots_history TO service_role;

ALTER TABLE public.homepage_banner_slots_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read banner slots history" ON public.homepage_banner_slots_history;
CREATE POLICY "admins read banner slots history"
  ON public.homepage_banner_slots_history FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "admins manage banner slots history" ON public.homepage_banner_slots_history;
CREATE POLICY "admins manage banner slots history"
  ON public.homepage_banner_slots_history FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS idx_banner_slots_history_archived
  ON public.homepage_banner_slots_history(archived_at DESC);
CREATE INDEX IF NOT EXISTS idx_banner_slots_history_domain
  ON public.homepage_banner_slots_history(domain);

-- Public RPC to bump metrics (impression/click, plus optional seconds shown)
CREATE OR REPLACE FUNCTION public.bump_banner_slot_metric(
  p_slot_id uuid,
  p_kind text,
  p_seconds integer DEFAULT 0
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
BEGIN
  IF p_kind NOT IN ('impression','click','tick') THEN
    RAISE EXCEPTION 'invalid kind';
  END IF;
  UPDATE public.homepage_banner_slots
     SET impressions = impressions + CASE WHEN p_kind='impression' THEN 1 ELSE 0 END,
         clicks      = clicks      + CASE WHEN p_kind='click'      THEN 1 ELSE 0 END,
         seconds_shown = seconds_shown + GREATEST(0, COALESCE(p_seconds,0)),
         last_shown_at = now()
   WHERE id = p_slot_id;
END; $$;

GRANT EXECUTE ON FUNCTION public.bump_banner_slot_metric(uuid, text, integer) TO anon, authenticated;

-- Archive expired slots into the history table and remove them
CREATE OR REPLACE FUNCTION public.archive_expired_banner_slots()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
DECLARE v_count integer;
BEGIN
  WITH moved AS (
    INSERT INTO public.homepage_banner_slots_history (
      slot_id, domain, label_price, currency, label_kind, cta_url,
      starts_at, ends_at, is_paid, source, logo_url, brand_color,
      duration_days, impressions, clicks, seconds_shown,
      account_name, account_number, created_by
    )
    SELECT id, domain, label_price, currency, label_kind, cta_url,
           starts_at, ends_at, is_paid, source, logo_url, brand_color,
           duration_days, impressions, clicks, seconds_shown,
           account_name, account_number, created_by
      FROM public.homepage_banner_slots
     WHERE ends_at <= now()
    RETURNING slot_id
  ),
  del AS (
    DELETE FROM public.homepage_banner_slots
     WHERE id IN (SELECT slot_id FROM moved)
     RETURNING 1
  )
  SELECT count(*) INTO v_count FROM del;
  RETURN COALESCE(v_count, 0);
END; $$;

GRANT EXECUTE ON FUNCTION public.archive_expired_banner_slots() TO authenticated, service_role;

-- Hourly cron to auto-archive expired slots
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'archive-banner-slots-hourly') THEN
    PERFORM cron.unschedule('archive-banner-slots-hourly');
  END IF;
  PERFORM cron.schedule(
    'archive-banner-slots-hourly',
    '7 * * * *',
    $cron$SELECT public.archive_expired_banner_slots();$cron$
  );
END $$;
