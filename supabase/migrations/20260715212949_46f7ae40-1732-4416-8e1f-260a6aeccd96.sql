
CREATE TABLE public.affiliate_postback_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL,
  url text NOT NULL,
  ip_hash text,
  user_agent text,
  raw_query jsonb,
  raw_body text,
  parsed_params jsonb,
  sid uuid,
  registrar text,
  external_ref text,
  amount_cents integer,
  currency text,
  status text NOT NULL,
  error text,
  http_status integer NOT NULL,
  matched_count integer NOT NULL DEFAULT 0
);

GRANT SELECT ON public.affiliate_postback_logs TO authenticated;
GRANT ALL ON public.affiliate_postback_logs TO service_role;

ALTER TABLE public.affiliate_postback_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read affiliate postback logs"
  ON public.affiliate_postback_logs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX idx_affiliate_postback_logs_created ON public.affiliate_postback_logs (created_at DESC);
CREATE INDEX idx_affiliate_postback_logs_status ON public.affiliate_postback_logs (status);
CREATE INDEX idx_affiliate_postback_logs_sid ON public.affiliate_postback_logs (sid) WHERE sid IS NOT NULL;
