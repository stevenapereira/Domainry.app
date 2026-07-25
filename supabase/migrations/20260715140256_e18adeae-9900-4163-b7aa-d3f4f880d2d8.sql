
CREATE TABLE public.affiliate_validation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  registrar text NOT NULL,
  effective_source text NOT NULL,
  effective_id_masked text,
  sample_domain text NOT NULL,
  sample_url text NOT NULL,
  marker text,
  detected boolean NOT NULL DEFAULT false,
  issue_type text NOT NULL,
  message text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.affiliate_validation_runs TO authenticated;
GRANT ALL ON public.affiliate_validation_runs TO service_role;

ALTER TABLE public.affiliate_validation_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view affiliate validation runs"
  ON public.affiliate_validation_runs
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX affiliate_validation_runs_created_at_idx
  ON public.affiliate_validation_runs (created_at DESC);
CREATE INDEX affiliate_validation_runs_registrar_idx
  ON public.affiliate_validation_runs (registrar, created_at DESC);
CREATE INDEX affiliate_validation_runs_issue_idx
  ON public.affiliate_validation_runs (issue_type, created_at DESC);
CREATE INDEX affiliate_validation_runs_run_id_idx
  ON public.affiliate_validation_runs (run_id);
