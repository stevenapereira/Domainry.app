
CREATE TABLE public.listing_metrics (
  listing_id uuid PRIMARY KEY REFERENCES public.listings(id) ON DELETE CASCADE,
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.listing_metrics TO authenticated;
GRANT ALL ON public.listing_metrics TO service_role;

ALTER TABLE public.listing_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners view own listing metrics"
  ON public.listing_metrics FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_metrics.listing_id AND l.seller_id = auth.uid()));

CREATE POLICY "Admins view all listing metrics"
  ON public.listing_metrics FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.bump_listing_metric(p_listing_id uuid, p_kind text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_kind NOT IN ('impression','click') THEN
    RAISE EXCEPTION 'invalid kind';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = p_listing_id) THEN
    RETURN;
  END IF;
  INSERT INTO public.listing_metrics(listing_id, impressions, clicks)
  VALUES (p_listing_id, CASE WHEN p_kind='impression' THEN 1 ELSE 0 END, CASE WHEN p_kind='click' THEN 1 ELSE 0 END)
  ON CONFLICT (listing_id) DO UPDATE
    SET impressions = public.listing_metrics.impressions + EXCLUDED.impressions,
        clicks = public.listing_metrics.clicks + EXCLUDED.clicks,
        updated_at = now();
END;
$$;

GRANT EXECUTE ON FUNCTION public.bump_listing_metric(uuid, text) TO anon, authenticated;
