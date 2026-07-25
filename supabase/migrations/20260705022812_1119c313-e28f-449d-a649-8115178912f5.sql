
CREATE TABLE public.dropped_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text NOT NULL UNIQUE,
  tld text NOT NULL,
  length int NOT NULL,
  score int NOT NULL DEFAULT 0,
  source text NOT NULL,
  is_dictionary_word boolean NOT NULL DEFAULT false,
  seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dropped_domains_score_idx ON public.dropped_domains (score DESC, seen_at DESC);
CREATE INDEX dropped_domains_tld_idx ON public.dropped_domains (tld);

GRANT SELECT ON public.dropped_domains TO anon, authenticated;
GRANT ALL ON public.dropped_domains TO service_role;

ALTER TABLE public.dropped_domains ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view dropped domains"
  ON public.dropped_domains FOR SELECT
  USING (true);
