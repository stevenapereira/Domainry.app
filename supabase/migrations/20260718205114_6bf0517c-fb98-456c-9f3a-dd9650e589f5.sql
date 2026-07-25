CREATE TABLE public.banner_rotation_audit (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('rules_change','rotation_snapshot')),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_settings JSONB,
  eligible JSONB NOT NULL DEFAULT '[]'::jsonb,
  rotation JSONB NOT NULL DEFAULT '[]'::jsonb,
  fallback JSONB,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_banner_rotation_audit_created_at ON public.banner_rotation_audit (created_at DESC);
CREATE INDEX idx_banner_rotation_audit_kind ON public.banner_rotation_audit (kind, created_at DESC);

GRANT SELECT, INSERT ON public.banner_rotation_audit TO authenticated;
GRANT ALL ON public.banner_rotation_audit TO service_role;

ALTER TABLE public.banner_rotation_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read banner rotation audit"
  ON public.banner_rotation_audit FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert banner rotation audit"
  ON public.banner_rotation_audit FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
