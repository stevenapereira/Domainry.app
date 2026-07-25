CREATE TABLE public.credential_reencrypt_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  actor_email text,
  dry_run boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending',
  total_rows integer NOT NULL DEFAULT 0,
  processed_rows integer NOT NULL DEFAULT 0,
  updated_rows integer NOT NULL DEFAULT 0,
  updated_fields integer NOT NULL DEFAULT 0,
  primary_kid text,
  legacy_kids text[] NOT NULL DEFAULT ARRAY[]::text[],
  pending_sources text[] NOT NULL DEFAULT ARRAY[]::text[],
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT credential_reencrypt_jobs_status_chk
    CHECK (status IN ('pending','running','completed','failed','cancelled'))
);

CREATE INDEX credential_reencrypt_jobs_started_idx
  ON public.credential_reencrypt_jobs (started_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.credential_reencrypt_jobs TO authenticated;
GRANT ALL ON public.credential_reencrypt_jobs TO service_role;

ALTER TABLE public.credential_reencrypt_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read reencrypt jobs"
  ON public.credential_reencrypt_jobs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins insert reencrypt jobs"
  ON public.credential_reencrypt_jobs FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins update reencrypt jobs"
  ON public.credential_reencrypt_jobs FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));