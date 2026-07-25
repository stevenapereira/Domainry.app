
CREATE OR REPLACE FUNCTION public.prune_loader_failure_logs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days integer;
  v_deleted integer;
BEGIN
  -- Only admins may invoke via RPC. Scheduled pg_cron runs as the job owner
  -- (auth.uid() is NULL there), so we allow that path through.
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT COALESCE(NULLIF((value)::text, 'null')::integer, 30)
    INTO v_days
    FROM public.platform_settings
   WHERE key = 'loader_failure_logs_retention_days';

  IF v_days IS NULL OR v_days < 1 THEN
    v_days := 30;
  END IF;

  WITH deleted AS (
    DELETE FROM public.loader_failure_logs
     WHERE created_at < now() - make_interval(days => v_days)
     RETURNING 1
  )
  SELECT COUNT(*) INTO v_deleted FROM deleted;

  RETURN COALESCE(v_deleted, 0);
END;
$$;
