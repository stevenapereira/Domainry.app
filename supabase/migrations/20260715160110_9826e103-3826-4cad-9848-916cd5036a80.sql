
CREATE TABLE public.humbleworth_upstream_events (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  from_state TEXT,
  to_state TEXT NOT NULL CHECK (to_state IN ('healthy','cooldown')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  cooldown_ms BIGINT,
  reason TEXT,
  webhook_status TEXT,
  webhook_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.humbleworth_upstream_events TO authenticated;
GRANT ALL ON public.humbleworth_upstream_events TO service_role;
ALTER TABLE public.humbleworth_upstream_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can read upstream events"
  ON public.humbleworth_upstream_events
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
CREATE INDEX humbleworth_upstream_events_created_idx
  ON public.humbleworth_upstream_events (created_at DESC);
