CREATE TABLE public.public_drops_refresh_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  triggered_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ip_hash text,
  user_agent text,
  scanned integer NOT NULL DEFAULT 0,
  considered integer NOT NULL DEFAULT 0,
  new_count integer NOT NULL DEFAULT 0,
  new_domains jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'ok',
  error_message text
);

CREATE INDEX idx_public_drops_refresh_logs_triggered_at
  ON public.public_drops_refresh_logs (triggered_at DESC);

GRANT ALL ON public.public_drops_refresh_logs TO service_role;
GRANT SELECT ON public.public_drops_refresh_logs TO authenticated;

ALTER TABLE public.public_drops_refresh_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view public drops refresh logs"
  ON public.public_drops_refresh_logs
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));