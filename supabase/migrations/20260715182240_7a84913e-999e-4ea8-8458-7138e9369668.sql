
CREATE TABLE public.sbom_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commit_sha TEXT NOT NULL,
  ref TEXT,
  actor TEXT,
  event_name TEXT,
  workflow_run_id TEXT,
  workflow_run_url TEXT,
  component_count INTEGER NOT NULL DEFAULT 0,
  added_count INTEGER NOT NULL DEFAULT 0,
  removed_count INTEGER NOT NULL DEFAULT 0,
  changed_count INTEGER NOT NULL DEFAULT 0,
  violation_count INTEGER NOT NULL DEFAULT 0,
  components JSONB NOT NULL DEFAULT '[]'::jsonb,
  diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  advisories JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_cves JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sbom_snapshots_commit_sha_key ON public.sbom_snapshots(commit_sha);
CREATE INDEX sbom_snapshots_created_at_idx ON public.sbom_snapshots(created_at DESC);

GRANT SELECT ON public.sbom_snapshots TO authenticated;
GRANT ALL ON public.sbom_snapshots TO service_role;

ALTER TABLE public.sbom_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins and auditors can view SBOM snapshots"
  ON public.sbom_snapshots FOR SELECT
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'auditor')
  );
