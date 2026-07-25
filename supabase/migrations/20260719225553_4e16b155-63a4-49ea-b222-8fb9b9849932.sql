
CREATE TABLE public.backup_event_log (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('backup','restore')),
  phase text,
  current_item text,
  message text,
  processed_rows bigint,
  total_rows bigint,
  processed_items integer,
  total_items integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX backup_event_log_kind_created_idx ON public.backup_event_log (kind, created_at DESC);
CREATE INDEX backup_event_log_job_created_idx  ON public.backup_event_log (job_id, created_at DESC);

GRANT SELECT ON public.backup_event_log TO authenticated;
GRANT ALL ON public.backup_event_log TO service_role;

ALTER TABLE public.backup_event_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read backup event log"
  ON public.backup_event_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.prune_backup_event_log()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_deleted integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  WITH d AS (
    DELETE FROM public.backup_event_log
     WHERE created_at < now() - interval '48 hours'
     RETURNING 1
  )
  SELECT COUNT(*) INTO v_deleted FROM d;
  RETURN COALESCE(v_deleted, 0);
END;
$$;
