
-- Default retention setting (days). Admins can change this via platform_settings.
INSERT INTO public.platform_settings (key, value)
VALUES ('loader_failure_logs_retention_days', to_jsonb(30))
ON CONFLICT (key) DO NOTHING;

-- Prune function: reads the setting (falls back to 30), returns number of rows deleted.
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

-- Allow admins to invoke manually; the SECURITY DEFINER body still runs as owner.
REVOKE ALL ON FUNCTION public.prune_loader_failure_logs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prune_loader_failure_logs() TO authenticated, service_role;

-- Schedule a daily prune at 03:17 UTC. Safe to re-run: unschedule first if present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-loader-failure-logs') THEN
    PERFORM cron.unschedule('prune-loader-failure-logs');
  END IF;
  PERFORM cron.schedule(
    'prune-loader-failure-logs',
    '17 3 * * *',
    $cmd$SELECT public.prune_loader_failure_logs();$cmd$
  );
END $$;
