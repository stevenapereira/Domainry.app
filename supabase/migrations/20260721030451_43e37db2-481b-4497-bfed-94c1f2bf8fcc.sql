CREATE TABLE public.drop_source_run_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.drop_source_runs(id) ON DELETE CASCADE,
  stage text NOT NULL,
  stage_detail text,
  progress_current integer NOT NULL DEFAULT 0,
  progress_total integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.drop_source_run_stages TO authenticated;
GRANT ALL ON public.drop_source_run_stages TO service_role;
ALTER TABLE public.drop_source_run_stages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view run stages" ON public.drop_source_run_stages
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE INDEX idx_drop_source_run_stages_run ON public.drop_source_run_stages(run_id, created_at);