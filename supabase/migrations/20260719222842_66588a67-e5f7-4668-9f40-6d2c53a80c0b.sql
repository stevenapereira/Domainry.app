
-- Storage policies: only admins can read/write the private 'backups' bucket via SQL/API.
-- (Server code uses supabaseAdmin which bypasses RLS regardless.)
CREATE POLICY "Admins can read backups" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'backups' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can write backups" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'backups' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete backups" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'backups' AND public.has_role(auth.uid(), 'admin'));

-- Retention audit table
CREATE TABLE public.backup_retention_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  triggered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  policy JSONB NOT NULL DEFAULT '{}'::jsonb,
  scanned_count INTEGER NOT NULL DEFAULT 0,
  deleted_count INTEGER NOT NULL DEFAULT 0,
  deleted_paths JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.backup_retention_runs TO authenticated;
GRANT ALL ON public.backup_retention_runs TO service_role;

ALTER TABLE public.backup_retention_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view retention runs" ON public.backup_retention_runs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Seed default retention policy in platform_settings if missing
INSERT INTO public.platform_settings(key, value)
VALUES ('backup_retention', jsonb_build_object(
  'enabled', false,
  'max_backups', 20,
  'max_age_days', 30,
  'auto_persist', false
))
ON CONFLICT (key) DO NOTHING;
