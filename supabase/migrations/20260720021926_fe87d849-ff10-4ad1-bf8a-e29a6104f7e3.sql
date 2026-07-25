
CREATE TABLE public.release_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_tag text NOT NULL,
  environment text NOT NULL DEFAULT 'production',
  notes text,
  marked_known_good boolean NOT NULL DEFAULT false,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_by_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX release_log_created_idx ON public.release_log (created_at DESC);
CREATE INDEX release_log_known_good_idx ON public.release_log (marked_known_good) WHERE marked_known_good;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.release_log TO authenticated;
GRANT ALL ON public.release_log TO service_role;

ALTER TABLE public.release_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read releases"
  ON public.release_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert releases"
  ON public.release_log FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update releases"
  ON public.release_log FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete releases"
  ON public.release_log FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
