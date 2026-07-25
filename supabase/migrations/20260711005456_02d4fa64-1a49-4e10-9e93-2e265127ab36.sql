
ALTER TABLE public.blog_posts ADD COLUMN IF NOT EXISTS scheduled_publish_at timestamptz;
CREATE INDEX IF NOT EXISTS blog_posts_scheduled_publish_at_idx
  ON public.blog_posts (scheduled_publish_at)
  WHERE scheduled_publish_at IS NOT NULL AND published = false;

CREATE OR REPLACE FUNCTION public.publish_scheduled_blog_posts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  WITH updated AS (
    UPDATE public.blog_posts
       SET published = true,
           published_at = COALESCE(published_at, now()),
           scheduled_publish_at = NULL,
           updated_at = now()
     WHERE published = false
       AND scheduled_publish_at IS NOT NULL
       AND scheduled_publish_at <= now()
     RETURNING 1
  )
  SELECT COUNT(*) INTO n FROM updated;
  RETURN COALESCE(n, 0);
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('publish-scheduled-blog-posts')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'publish-scheduled-blog-posts');
    PERFORM cron.schedule(
      'publish-scheduled-blog-posts',
      '* * * * *',
      $c$SELECT public.publish_scheduled_blog_posts();$c$
    );
  END IF;
END $$;
