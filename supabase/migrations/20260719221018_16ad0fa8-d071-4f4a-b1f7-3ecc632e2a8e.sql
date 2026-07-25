
CREATE TABLE public.restore_progress (
  job_id uuid PRIMARY KEY,
  phase text NOT NULL DEFAULT 'starting',
  current_item text,
  processed_rows integer NOT NULL DEFAULT 0,
  total_rows integer NOT NULL DEFAULT 0,
  processed_items integer NOT NULL DEFAULT 0,
  total_items integer NOT NULL DEFAULT 0,
  message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.restore_progress TO authenticated;
GRANT ALL ON public.restore_progress TO service_role;

ALTER TABLE public.restore_progress ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read restore progress"
ON public.restore_progress
FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

ALTER PUBLICATION supabase_realtime ADD TABLE public.restore_progress;
ALTER TABLE public.restore_progress REPLICA IDENTITY FULL;
