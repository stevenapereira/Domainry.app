
CREATE TABLE public.blog_news_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL CHECK (status IN ('success','failed')),
  triggered_by TEXT NOT NULL DEFAULT 'cron',
  inserted_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  source_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  error_message TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.blog_news_runs TO authenticated;
GRANT ALL ON public.blog_news_runs TO service_role;

ALTER TABLE public.blog_news_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view blog news runs"
  ON public.blog_news_runs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX blog_news_runs_created_at_idx ON public.blog_news_runs (created_at DESC);
