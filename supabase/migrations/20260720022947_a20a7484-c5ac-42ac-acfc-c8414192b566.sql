
CREATE TABLE public.ticker_click_events (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  message_id text,
  listing_id uuid,
  href text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticker_click_events_msg_idx ON public.ticker_click_events(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX ticker_click_events_listing_idx ON public.ticker_click_events(listing_id) WHERE listing_id IS NOT NULL;
CREATE INDEX ticker_click_events_created_idx ON public.ticker_click_events(created_at DESC);

GRANT SELECT ON public.ticker_click_events TO authenticated;
GRANT ALL ON public.ticker_click_events TO service_role;
ALTER TABLE public.ticker_click_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read ticker clicks" ON public.ticker_click_events FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Public insert via security-definer RPC (no anon table grant needed)
CREATE OR REPLACE FUNCTION public.record_ticker_click(
  p_message_id text,
  p_listing_id uuid,
  p_href text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_message_id IS NULL AND p_listing_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.ticker_click_events(message_id, listing_id, href)
  VALUES (
    NULLIF(left(coalesce(p_message_id,''), 64), ''),
    p_listing_id,
    NULLIF(left(coalesce(p_href,''), 2048), '')
  );
END;
$$;
REVOKE ALL ON FUNCTION public.record_ticker_click(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_ticker_click(text, uuid, text) TO anon, authenticated;

-- Aggregated counts for admin dashboard
CREATE OR REPLACE FUNCTION public.get_ticker_click_counts()
RETURNS TABLE(
  message_id text,
  listing_id uuid,
  href text,
  total_clicks bigint,
  clicks_7d bigint,
  last_click_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.message_id,
    e.listing_id,
    (array_agg(e.href ORDER BY e.created_at DESC))[1] AS href,
    COUNT(*)::bigint AS total_clicks,
    COUNT(*) FILTER (WHERE e.created_at > now() - interval '7 days')::bigint AS clicks_7d,
    MAX(e.created_at) AS last_click_at
  FROM public.ticker_click_events e
  WHERE public.has_role(auth.uid(), 'admin')
  GROUP BY e.message_id, e.listing_id
  ORDER BY total_clicks DESC;
$$;
REVOKE ALL ON FUNCTION public.get_ticker_click_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ticker_click_counts() TO authenticated;
