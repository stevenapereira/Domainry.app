
CREATE TABLE public.smoke_check_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('pre_publish','post_publish')),
  origin text NOT NULL,
  total int NOT NULL DEFAULT 0,
  passed int NOT NULL DEFAULT 0,
  failed int NOT NULL DEFAULT 0,
  warned int NOT NULL DEFAULT 0,
  critical_failed int NOT NULL DEFAULT 0,
  ok boolean NOT NULL DEFAULT false,
  results jsonb NOT NULL DEFAULT '[]'::jsonb,
  triggered_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.smoke_check_runs TO authenticated;
GRANT ALL ON public.smoke_check_runs TO service_role;

ALTER TABLE public.smoke_check_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view smoke check runs"
  ON public.smoke_check_runs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert smoke check runs"
  ON public.smoke_check_runs FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX smoke_check_runs_created_at_idx ON public.smoke_check_runs (created_at DESC);
CREATE INDEX smoke_check_runs_kind_created_at_idx ON public.smoke_check_runs (kind, created_at DESC);
