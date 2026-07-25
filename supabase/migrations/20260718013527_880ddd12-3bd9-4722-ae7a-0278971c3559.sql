
CREATE TABLE IF NOT EXISTS public.listing_metric_events (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  listing_type text NOT NULL DEFAULT 'unknown',
  device text NOT NULL DEFAULT 'unknown',
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (listing_id, day, listing_type, device)
);

CREATE INDEX IF NOT EXISTS listing_metric_events_listing_day_idx
  ON public.listing_metric_events (listing_id, day DESC);

GRANT SELECT ON public.listing_metric_events TO authenticated;
GRANT ALL ON public.listing_metric_events TO service_role;

ALTER TABLE public.listing_metric_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read their listing metric events"
  ON public.listing_metric_events FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.listings l
       WHERE l.id = listing_metric_events.listing_id
         AND l.seller_id = auth.uid()
    )
    OR public.has_role(auth.uid(), 'admin')
  );

-- Extended bump: accepts type + device, updates aggregate counter and daily bucket.
CREATE OR REPLACE FUNCTION public.bump_listing_metric(
  p_listing_id uuid,
  p_kind text,
  p_listing_type text DEFAULT 'unknown',
  p_device text DEFAULT 'unknown'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text := COALESCE(NULLIF(p_listing_type,''),'unknown');
  v_device text := COALESCE(NULLIF(p_device,''),'unknown');
BEGIN
  IF p_kind NOT IN ('impression','click') THEN
    RAISE EXCEPTION 'invalid kind';
  END IF;

  -- Rolling totals
  INSERT INTO public.listing_metrics(listing_id, impressions, clicks, updated_at)
  VALUES (
    p_listing_id,
    CASE WHEN p_kind = 'impression' THEN 1 ELSE 0 END,
    CASE WHEN p_kind = 'click' THEN 1 ELSE 0 END,
    now()
  )
  ON CONFLICT (listing_id) DO UPDATE
    SET impressions = public.listing_metrics.impressions + EXCLUDED.impressions,
        clicks = public.listing_metrics.clicks + EXCLUDED.clicks,
        updated_at = now();

  -- Daily breakdown
  INSERT INTO public.listing_metric_events(listing_id, day, listing_type, device, impressions, clicks)
  VALUES (
    p_listing_id,
    (now() AT TIME ZONE 'utc')::date,
    v_type,
    v_device,
    CASE WHEN p_kind = 'impression' THEN 1 ELSE 0 END,
    CASE WHEN p_kind = 'click' THEN 1 ELSE 0 END
  )
  ON CONFLICT (listing_id, day, listing_type, device) DO UPDATE
    SET impressions = public.listing_metric_events.impressions + EXCLUDED.impressions,
        clicks = public.listing_metric_events.clicks + EXCLUDED.clicks,
        updated_at = now();
END;
$$;
