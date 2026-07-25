
CREATE OR REPLACE FUNCTION public.set_blog_news_cron(p_schedule text, p_url text, p_secret text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  cmd text;
BEGIN
  cmd := format(
    $c$SELECT net.http_post(
      url := %L,
      headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', %L),
      body := '{}'::jsonb
    );$c$,
    p_url, p_secret
  );
  PERFORM cron.unschedule('blog-fetch-news') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'blog-fetch-news');
  PERFORM cron.schedule('blog-fetch-news', p_schedule, cmd);
END;
$$;

CREATE OR REPLACE FUNCTION public.unset_blog_news_cron()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
BEGIN
  PERFORM cron.unschedule('blog-fetch-news') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'blog-fetch-news');
END;
$$;

REVOKE ALL ON FUNCTION public.set_blog_news_cron(text, text, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.unset_blog_news_cron() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_blog_news_cron(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.unset_blog_news_cron() TO service_role;

-- Seed default settings (kept in existing platform_settings jsonb store)
INSERT INTO public.platform_settings (key, value)
VALUES
  ('blog_news_schedule', to_jsonb('0 9 * * *'::text)),
  ('blog_news_auto_publish', to_jsonb(false)),
  ('blog_news_query', to_jsonb('domain names news industry trends'::text)),
  ('blog_news_last_run_at', 'null'::jsonb),
  ('blog_news_last_status', 'null'::jsonb)
ON CONFLICT (key) DO NOTHING;
