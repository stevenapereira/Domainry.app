
-- CZDS import scheduler + settings storage
INSERT INTO public.platform_settings(key, value)
VALUES ('czds_import_config', jsonb_build_object(
  'enabled', false,
  'max_tlds', 3,
  'max_domains_per_tld', 500,
  'budget_ms', 25000
))
ON CONFLICT (key) DO NOTHING;

-- Admin: read schedule + config
CREATE OR REPLACE FUNCTION public.admin_get_czds_import_schedule()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_schedule text;
  v_active boolean;
  v_cfg jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  SELECT schedule, active INTO v_schedule, v_active
    FROM cron.job WHERE jobname = 'czds-import-daily' LIMIT 1;
  SELECT value INTO v_cfg
    FROM public.platform_settings WHERE key = 'czds_import_config';
  RETURN jsonb_build_object(
    'schedule', v_schedule,
    'active', v_active,
    'config', COALESCE(v_cfg, jsonb_build_object(
      'enabled', false,
      'max_tlds', 3,
      'max_domains_per_tld', 500,
      'budget_ms', 25000
    ))
  );
END;
$$;

-- Admin: update schedule + config; ensure job exists
CREATE OR REPLACE FUNCTION public.admin_set_czds_import_schedule(
  p_schedule text,
  p_enabled boolean,
  p_max_tlds int,
  p_max_domains_per_tld int,
  p_budget_ms int
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_jobid bigint;
  v_prev text;
  v_secret text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF p_schedule IS NULL OR length(trim(p_schedule)) = 0 THEN
    RAISE EXCEPTION 'Schedule required';
  END IF;
  IF p_max_tlds < 1 OR p_max_tlds > 50 THEN
    RAISE EXCEPTION 'max_tlds must be 1..50';
  END IF;
  IF p_max_domains_per_tld < 1 OR p_max_domains_per_tld > 5000 THEN
    RAISE EXCEPTION 'max_domains_per_tld must be 1..5000';
  END IF;

  SELECT jobid, schedule INTO v_jobid, v_prev
    FROM cron.job WHERE jobname = 'czds-import-daily' LIMIT 1;

  IF v_jobid IS NULL THEN
    -- Create the job the first time it's saved.
    PERFORM cron.schedule(
      'czds-import-daily',
      p_schedule,
      $CRON$
      SELECT net.http_post(
        url := 'https://project--48b16d74-b6e0-4c6c-9f26-1c6d86cd1306.lovable.app/api/public/hooks/czds-import',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1)
        ),
        body := '{}'::jsonb
      );
      $CRON$
    );
  ELSE
    PERFORM cron.alter_job(job_id := v_jobid, schedule := p_schedule, active := p_enabled);
  END IF;

  -- Also toggle active state on freshly-created job
  IF v_jobid IS NULL THEN
    SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'czds-import-daily' LIMIT 1;
    IF v_jobid IS NOT NULL THEN
      PERFORM cron.alter_job(job_id := v_jobid, active := p_enabled);
    END IF;
  END IF;

  INSERT INTO public.platform_settings(key, value)
  VALUES ('czds_import_config', jsonb_build_object(
    'enabled', p_enabled,
    'max_tlds', p_max_tlds,
    'max_domains_per_tld', p_max_domains_per_tld,
    'budget_ms', p_budget_ms
  ))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'schedule', p_schedule,
    'previous_schedule', v_prev,
    'active', p_enabled
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_get_czds_import_schedule() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_czds_import_schedule(text, boolean, int, int, int) TO authenticated;
