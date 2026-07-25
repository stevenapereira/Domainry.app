
CREATE OR REPLACE FUNCTION public.admin_get_drops_schedule()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_schedule text;
  v_active boolean;
  v_cap int;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  SELECT schedule, active INTO v_schedule, v_active
    FROM cron.job WHERE jobname = 'refresh-dropped-domains-daily' LIMIT 1;
  SELECT COALESCE(NULLIF((value)::text, 'null')::int, 500) INTO v_cap
    FROM public.platform_settings WHERE key = 'drops_import_cap';
  IF v_cap IS NULL THEN v_cap := 500; END IF;
  RETURN jsonb_build_object(
    'schedule', v_schedule,
    'active', v_active,
    'import_cap', v_cap
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_drops_schedule(p_schedule text, p_import_cap int)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_jobid bigint;
  v_prev_schedule text;
  v_prev_cap int;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF p_schedule IS NULL OR length(trim(p_schedule)) = 0 THEN
    RAISE EXCEPTION 'Schedule required';
  END IF;
  IF p_import_cap IS NULL OR p_import_cap < 1 OR p_import_cap > 500 THEN
    RAISE EXCEPTION 'Import cap must be between 1 and 500';
  END IF;

  SELECT jobid, schedule INTO v_jobid, v_prev_schedule
    FROM cron.job WHERE jobname = 'refresh-dropped-domains-daily' LIMIT 1;
  IF v_jobid IS NULL THEN
    RAISE EXCEPTION 'Drops cron job not found';
  END IF;

  PERFORM cron.alter_job(job_id := v_jobid, schedule := p_schedule);

  SELECT COALESCE(NULLIF((value)::text, 'null')::int, 500) INTO v_prev_cap
    FROM public.platform_settings WHERE key = 'drops_import_cap';

  INSERT INTO public.platform_settings(key, value)
  VALUES ('drops_import_cap', to_jsonb(p_import_cap))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'schedule', p_schedule,
    'previous_schedule', v_prev_schedule,
    'import_cap', p_import_cap,
    'previous_import_cap', v_prev_cap
  );
END;
$$;
