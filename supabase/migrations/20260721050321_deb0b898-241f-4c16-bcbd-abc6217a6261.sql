CREATE OR REPLACE FUNCTION public.insights_domain_detail(
  p_domain text,
  p_from timestamptz,
  p_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_domain text := lower(coalesce(p_domain, ''));
  v_result jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  WITH ev AS (
    SELECT
      e.event_name,
      e.created_at,
      e.session_id,
      e.path,
      coalesce(nullif(e.properties->>'referrer',''), '(direct)') AS referrer,
      coalesce(nullif(e.properties->>'device',''), '(unknown)') AS device
    FROM public.analytics_events e
    WHERE e.bot = false
      AND e.created_at BETWEEN p_from AND p_to
      AND lower(coalesce(e.properties->>'domain','')) = v_domain
      AND e.event_name IN ('domain_view','domain_click','domain_quickview','favorite_toggle')
  ),
  totals AS (
    SELECT
      count(*) FILTER (WHERE event_name='domain_view')::bigint      AS views,
      count(*) FILTER (WHERE event_name='domain_click')::bigint     AS clicks,
      count(*) FILTER (WHERE event_name='domain_quickview')::bigint AS quickviews,
      count(*) FILTER (WHERE event_name='favorite_toggle')::bigint  AS favorites,
      count(DISTINCT session_id)::bigint                            AS sessions
    FROM ev
  ),
  by_day AS (
    SELECT
      to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
      count(*) FILTER (WHERE event_name='domain_view')::bigint     AS views,
      count(*) FILTER (WHERE event_name='domain_click')::bigint    AS clicks,
      count(*) FILTER (WHERE event_name='favorite_toggle')::bigint AS favorites
    FROM ev
    GROUP BY 1 ORDER BY 1
  ),
  by_event AS (
    SELECT event_name, count(*)::bigint AS total
    FROM ev GROUP BY 1 ORDER BY 2 DESC
  ),
  by_path AS (
    SELECT coalesce(path,'(none)') AS path, count(*)::bigint AS hits
    FROM ev WHERE path IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC LIMIT 10
  ),
  by_ref AS (
    SELECT referrer, count(*)::bigint AS visits
    FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 10
  ),
  by_dev AS (
    SELECT device, count(*)::bigint AS sessions
    FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 10
  )
  SELECT jsonb_build_object(
    'domain', v_domain,
    'totals', (SELECT to_jsonb(t) FROM totals t),
    'byDay', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM by_day d), '[]'::jsonb),
    'byEvent', coalesce((SELECT jsonb_agg(to_jsonb(e)) FROM by_event e), '[]'::jsonb),
    'byPath', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM by_path p), '[]'::jsonb),
    'byReferrer', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM by_ref r), '[]'::jsonb),
    'byDevice', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM by_dev d), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.insights_domain_detail(text, timestamptz, timestamptz) TO authenticated;