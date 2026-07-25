
CREATE TABLE IF NOT EXISTS public.drop_source_settings (
  source text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  last_run_at timestamptz,
  notes text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.drop_source_settings TO authenticated;
GRANT ALL ON public.drop_source_settings TO service_role;
ALTER TABLE public.drop_source_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins manage drop source settings"
  ON public.drop_source_settings FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.drop_source_settings (source, enabled, notes) VALUES
  ('dynadot',          true,  'Public Marketplace + expired auctions'),
  ('godaddy_auctions', true,  'Public GoDaddy Auctions catalog'),
  ('sav',              true,  'Sav Marketplace + expired drops'),
  ('czds',             false, 'ICANN Centralized Zone Data — requires approval')
ON CONFLICT (source) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.drop_source_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  correlation_id text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running',
  fetched integer NOT NULL DEFAULT 0,
  new_inserted integer NOT NULL DEFAULT 0,
  duplicates_skipped integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  triggered_by uuid
);
CREATE INDEX IF NOT EXISTS drop_source_runs_source_idx ON public.drop_source_runs(source, started_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.drop_source_runs TO authenticated;
GRANT ALL ON public.drop_source_runs TO service_role;
ALTER TABLE public.drop_source_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins view drop source runs"
  ON public.drop_source_runs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins insert drop source runs"
  ON public.drop_source_runs FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
