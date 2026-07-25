
CREATE TABLE IF NOT EXISTS public.backup_retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  triggered_by uuid,
  trigger_source text NOT NULL DEFAULT 'manual',
  policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  scanned_count integer NOT NULL DEFAULT 0,
  deleted_count integer NOT NULL DEFAULT 0,
  deleted_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.backup_retention_runs TO authenticated;
GRANT ALL ON public.backup_retention_runs TO service_role;

ALTER TABLE public.backup_retention_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read backup retention runs" ON public.backup_retention_runs;
CREATE POLICY "Admins read backup retention runs"
  ON public.backup_retention_runs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.platform_settings(key, value)
VALUES ('backup_retention', jsonb_build_object(
  'enabled', false,
  'max_backups', 20,
  'max_age_days', 30,
  'auto_persist', false
))
ON CONFLICT (key) DO NOTHING;
