
CREATE TABLE public.loader_failure_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route text NOT NULL,
  correlation_id text NOT NULL,
  error_name text,
  error_message text,
  error_stack text,
  duration_ms integer,
  user_agent text,
  url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.loader_failure_logs TO authenticated;
GRANT ALL ON public.loader_failure_logs TO service_role;

ALTER TABLE public.loader_failure_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read loader failures"
  ON public.loader_failure_logs
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX loader_failure_logs_route_created_idx
  ON public.loader_failure_logs (route, created_at DESC);

CREATE INDEX loader_failure_logs_correlation_idx
  ON public.loader_failure_logs (correlation_id);
