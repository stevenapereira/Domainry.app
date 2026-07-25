
-- Add moderation status
DO $$ BEGIN
  CREATE TYPE public.drop_status AS ENUM ('pending','approved','rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS status public.drop_status NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid;

CREATE INDEX IF NOT EXISTS dropped_domains_status_idx ON public.dropped_domains(status);

-- Reset public policy to only show approved
DROP POLICY IF EXISTS "Public can view dropped domains" ON public.dropped_domains;
DROP POLICY IF EXISTS "Public can view approved dropped domains" ON public.dropped_domains;
CREATE POLICY "Public can view approved dropped domains"
  ON public.dropped_domains FOR SELECT
  TO anon, authenticated
  USING (status = 'approved');

-- Admin can view all
DROP POLICY IF EXISTS "Admins can view all dropped domains" ON public.dropped_domains;
CREATE POLICY "Admins can view all dropped domains"
  ON public.dropped_domains FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Admin can update status
DROP POLICY IF EXISTS "Admins can update dropped domains" ON public.dropped_domains;
CREATE POLICY "Admins can update dropped domains"
  ON public.dropped_domains FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
