
DROP POLICY IF EXISTS "Anyone may insert analytics events" ON public.analytics_events;

CREATE POLICY "Anyone may insert allowed analytics events"
  ON public.analytics_events
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    event_name IN (
      'blog_empty_state_viewed',
      'blog_rss_subscribe_opened',
      'blog_rss_subscribe_clicked',
      'blog_rss_copy_clicked',
      'blog_rss_raw_feed_clicked'
    )
    AND (user_id IS NULL OR user_id = auth.uid())
    AND length(coalesce(source, '')) <= 64
    AND length(coalesce(path, '')) <= 256
    AND length(coalesce(session_id, '')) <= 64
    AND octet_length(properties::text) <= 2048
  );
