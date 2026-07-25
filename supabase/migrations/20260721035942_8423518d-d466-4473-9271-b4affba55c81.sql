
-- 1. Bot flag
ALTER TABLE public.analytics_events
  ADD COLUMN IF NOT EXISTS bot boolean NOT NULL DEFAULT false;

-- 2. Extra indexes
CREATE INDEX IF NOT EXISTS analytics_events_created_idx
  ON public.analytics_events (created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_session_idx
  ON public.analytics_events (session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_path_idx
  ON public.analytics_events (path, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_user_idx
  ON public.analytics_events (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

-- 3. Broaden insert allow-list
DROP POLICY IF EXISTS "Anyone may insert allowed analytics events" ON public.analytics_events;
CREATE POLICY "Anyone may insert tracked events" ON public.analytics_events
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    event_name = ANY (ARRAY[
      'page_view','session_start','scroll_depth','dwell_seconds',
      'cta_click','domain_view','domain_click','domain_quickview',
      'search_query','filter_change','favorite_toggle',
      'signup','signin','signout','checkout_start','purchase',
      'banner_click','banner_impression','ticker_click',
      'blog_empty_state_viewed','blog_rss_subscribe_opened',
      'blog_rss_subscribe_clicked','blog_rss_copy_clicked','blog_rss_raw_feed_clicked'
    ])
    AND (user_id IS NULL OR user_id = auth.uid())
    AND length(COALESCE(source,''))     <= 64
    AND length(COALESCE(path,''))       <= 256
    AND length(COALESCE(session_id,'')) <= 64
    AND octet_length(properties::text)  <= 2048
  );

-- 4. Admin insight helpers
CREATE OR REPLACE FUNCTION public.insights_events_summary(p_from timestamptz, p_to timestamptz)
RETURNS TABLE(event_name text, total bigint, unique_sessions bigint, unique_users bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    e.event_name,
    COUNT(*)::bigint,
    COUNT(DISTINCT e.session_id)::bigint,
    COUNT(DISTINCT e.user_id)::bigint
  FROM public.analytics_events e
  WHERE public.has_role(auth.uid(),'admin')
    AND e.bot = false
    AND e.created_at BETWEEN p_from AND p_to
  GROUP BY e.event_name
  ORDER BY 2 DESC;
$$;

CREATE OR REPLACE FUNCTION public.insights_events_hourly(p_from timestamptz, p_to timestamptz)
RETURNS TABLE(bucket timestamptz, events bigint, sessions bigint, users bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    date_trunc('hour', e.created_at) AS bucket,
    COUNT(*)::bigint,
    COUNT(DISTINCT e.session_id)::bigint,
    COUNT(DISTINCT e.user_id)::bigint
  FROM public.analytics_events e
  WHERE public.has_role(auth.uid(),'admin')
    AND e.bot = false
    AND e.created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 1;
$$;

CREATE OR REPLACE FUNCTION public.insights_top_paths(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 25)
RETURNS TABLE(path text, views bigint, sessions bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    COALESCE(NULLIF(e.path,''),'(unknown)') AS path,
    COUNT(*)::bigint,
    COUNT(DISTINCT e.session_id)::bigint
  FROM public.analytics_events e
  WHERE public.has_role(auth.uid(),'admin')
    AND e.bot = false
    AND e.event_name = 'page_view'
    AND e.created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 2 DESC
  LIMIT LEAST(GREATEST(p_limit,1), 200);
$$;

CREATE OR REPLACE FUNCTION public.insights_top_ctas(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 25)
RETURNS TABLE(label text, clicks bigint, sessions bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    COALESCE(NULLIF(e.properties->>'label',''),'(unlabeled)') AS label,
    COUNT(*)::bigint,
    COUNT(DISTINCT e.session_id)::bigint
  FROM public.analytics_events e
  WHERE public.has_role(auth.uid(),'admin')
    AND e.bot = false
    AND e.event_name = 'cta_click'
    AND e.created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 2 DESC
  LIMIT LEAST(GREATEST(p_limit,1), 200);
$$;

CREATE OR REPLACE FUNCTION public.insights_search_terms(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 25)
RETURNS TABLE(q text, searches bigint, zero_results bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    lower(COALESCE(NULLIF(e.properties->>'q',''),'(blank)')) AS q,
    COUNT(*)::bigint,
    COUNT(*) FILTER (WHERE (e.properties->>'results')::int = 0)::bigint
  FROM public.analytics_events e
  WHERE public.has_role(auth.uid(),'admin')
    AND e.bot = false
    AND e.event_name = 'search_query'
    AND e.created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 2 DESC
  LIMIT LEAST(GREATEST(p_limit,1), 200);
$$;

CREATE OR REPLACE FUNCTION public.insights_top_domains(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 25)
RETURNS TABLE(domain text, views bigint, clicks bigint, favorites bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH ev AS (
    SELECT
      lower(COALESCE(NULLIF(properties->>'domain',''),'')) AS domain,
      event_name
    FROM public.analytics_events
    WHERE bot = false
      AND created_at BETWEEN p_from AND p_to
      AND event_name IN ('domain_view','domain_click','favorite_toggle')
  )
  SELECT
    domain,
    COUNT(*) FILTER (WHERE event_name='domain_view')::bigint,
    COUNT(*) FILTER (WHERE event_name='domain_click')::bigint,
    COUNT(*) FILTER (WHERE event_name='favorite_toggle')::bigint
  FROM ev
  WHERE public.has_role(auth.uid(),'admin') AND domain <> ''
  GROUP BY 1
  ORDER BY (COUNT(*) FILTER (WHERE event_name='domain_view')) DESC
  LIMIT LEAST(GREATEST(p_limit,1), 200);
$$;

CREATE OR REPLACE FUNCTION public.insights_funnel(p_from timestamptz, p_to timestamptz)
RETURNS TABLE(step text, count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT * FROM (VALUES
    ('page_view',       (SELECT COUNT(*)::bigint FROM public.analytics_events WHERE bot=false AND event_name='page_view'      AND created_at BETWEEN p_from AND p_to)),
    ('domain_view',     (SELECT COUNT(*)::bigint FROM public.analytics_events WHERE bot=false AND event_name='domain_view'    AND created_at BETWEEN p_from AND p_to)),
    ('domain_click',    (SELECT COUNT(*)::bigint FROM public.analytics_events WHERE bot=false AND event_name='domain_click'   AND created_at BETWEEN p_from AND p_to)),
    ('checkout_start',  (SELECT COUNT(*)::bigint FROM public.analytics_events WHERE bot=false AND event_name='checkout_start' AND created_at BETWEEN p_from AND p_to)),
    ('purchase',        (SELECT COUNT(*)::bigint FROM public.analytics_events WHERE bot=false AND event_name='purchase'       AND created_at BETWEEN p_from AND p_to))
  ) AS t(step, count)
  WHERE public.has_role(auth.uid(),'admin');
$$;

CREATE OR REPLACE FUNCTION public.insights_devices(p_from timestamptz, p_to timestamptz)
RETURNS TABLE(device text, sessions bigint, events bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    COALESCE(NULLIF(properties->>'device',''),'unknown') AS device,
    COUNT(DISTINCT session_id)::bigint,
    COUNT(*)::bigint
  FROM public.analytics_events
  WHERE public.has_role(auth.uid(),'admin')
    AND bot = false
    AND created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 2 DESC;
$$;

CREATE OR REPLACE FUNCTION public.insights_referrers(p_from timestamptz, p_to timestamptz, p_limit int DEFAULT 25)
RETURNS TABLE(referrer text, sessions bigint, visits bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    COALESCE(NULLIF(properties->>'referrer',''),'(direct)') AS referrer,
    COUNT(DISTINCT session_id)::bigint,
    COUNT(*)::bigint
  FROM public.analytics_events
  WHERE public.has_role(auth.uid(),'admin')
    AND bot = false
    AND event_name = 'session_start'
    AND created_at BETWEEN p_from AND p_to
  GROUP BY 1 ORDER BY 2 DESC
  LIMIT LEAST(GREATEST(p_limit,1), 200);
$$;

CREATE OR REPLACE FUNCTION public.insights_recent_events(p_limit int DEFAULT 200)
RETURNS TABLE(id uuid, created_at timestamptz, event_name text, path text, source text, session_id text, user_id uuid, properties jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id, created_at, event_name, path, source, session_id, user_id, properties
  FROM public.analytics_events
  WHERE public.has_role(auth.uid(),'admin') AND bot = false
  ORDER BY created_at DESC
  LIMIT LEAST(GREATEST(p_limit,1), 500);
$$;
