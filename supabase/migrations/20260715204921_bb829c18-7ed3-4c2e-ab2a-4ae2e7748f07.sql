
CREATE TABLE public.drop_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  dropped_domain_id uuid NULL REFERENCES public.dropped_domains(id) ON DELETE SET NULL,
  domain text NOT NULL,
  registrar text NULL,
  target_url text NOT NULL,
  referrer text NULL,
  user_agent text NULL,
  ip_hash text NULL,
  converted boolean NOT NULL DEFAULT false,
  conversion_amount_cents integer NULL,
  conversion_currency text NULL,
  conversion_external_ref text NULL,
  conversion_meta jsonb NULL,
  converted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_drop_clicks_created_at ON public.drop_clicks (created_at DESC);
CREATE INDEX idx_drop_clicks_registrar ON public.drop_clicks (registrar);
CREATE INDEX idx_drop_clicks_user_id ON public.drop_clicks (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_drop_clicks_converted ON public.drop_clicks (converted) WHERE converted = true;
CREATE INDEX idx_drop_clicks_conversion_external_ref
  ON public.drop_clicks (registrar, conversion_external_ref)
  WHERE conversion_external_ref IS NOT NULL;

GRANT SELECT ON public.drop_clicks TO authenticated;
GRANT ALL ON public.drop_clicks TO service_role;

ALTER TABLE public.drop_clicks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read drop_clicks"
  ON public.drop_clicks FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
