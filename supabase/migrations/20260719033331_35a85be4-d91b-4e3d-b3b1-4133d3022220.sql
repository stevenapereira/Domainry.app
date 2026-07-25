
-- Read current takeover schedule + underlying cron job state
CREATE OR REPLACE FUNCTION public.admin_get_takeover_schedule()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_act_schedule text; v_act_active boolean;
  v_deact_schedule text; v_deact_active boolean;
  v_cfg jsonb;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  SELECT schedule, active INTO v_act_schedule, v_act_active
    FROM cron.job WHERE jobname = 'banner-drops-takeover-activate' LIMIT 1;
  SELECT schedule, active INTO v_deact_schedule, v_deact_active
    FROM cron.job WHERE jobname = 'banner-drops-takeover-deactivate' LIMIT 1;
  SELECT value INTO v_cfg
    FROM public.platform_settings WHERE key = 'drops_takeover_schedule';
  RETURN jsonb_build_object(
    'config', COALESCE(v_cfg, '{}'::jsonb),
    'activate', CASE WHEN v_act_schedule IS NULL THEN NULL
      ELSE jsonb_build_object('schedule', v_act_schedule, 'active', v_act_active) END,
    'deactivate', CASE WHEN v_deact_schedule IS NULL THEN NULL
      ELSE jsonb_build_object('schedule', v_deact_schedule, 'active', v_deact_active) END
  );
END;
$fn$;

-- Update schedule and (re)install the cron jobs that hit the takeover hook
CREATE OR REPLACE FUNCTION public.admin_set_takeover_schedule(
  p_enabled boolean,
  p_activate_cron text,
  p_deactivate_cron text,
  p_limit integer,
  p_duration_days integer,
  p_url text,
  p_secret text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $fn$
DECLARE
  v_body_act text;
  v_cmd_act text;
  v_cmd_deact text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF p_url IS NULL OR length(trim(p_url)) = 0 THEN
    RAISE EXCEPTION 'URL required';
  END IF;
  IF p_secret IS NULL OR length(trim(p_secret)) = 0 THEN
    RAISE EXCEPTION 'Secret required';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 24 THEN
    RAISE EXCEPTION 'Limit must be between 1 and 24';
  END IF;
  IF p_duration_days IS NULL OR p_duration_days < 1 OR p_duration_days > 30 THEN
    RAISE EXCEPTION 'Duration must be between 1 and 30 days';
  END IF;

  INSERT INTO public.platform_settings(key, value)
  VALUES ('drops_takeover_schedule', jsonb_build_object(
    'enabled', p_enabled,
    'activate_cron', p_activate_cron,
    'deactivate_cron', p_deactivate_cron,
    'limit', p_limit,
    'duration_days', p_duration_days,
    'updated_at', now()
  ))
  ON CONFLICT (key) DO UPDATE
     SET value = EXCLUDED.value, updated_at = now();

  -- Always clear existing jobs first so schedule updates cleanly
  PERFORM cron.unschedule('banner-drops-takeover-activate')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'banner-drops-takeover-activate');
  PERFORM cron.unschedule('banner-drops-takeover-deactivate')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'banner-drops-takeover-deactivate');

  IF p_enabled THEN
    v_body_act := format('{"action":"activate","limit":%s,"duration_days":%s}',
                        p_limit, p_duration_days);
    v_cmd_act := format(
      $c$SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', %L),
        body := %L::jsonb
      );$c$,
      p_url, p_secret, v_body_act
    );
    PERFORM cron.schedule('banner-drops-takeover-activate', p_activate_cron, v_cmd_act);

    IF p_deactivate_cron IS NOT NULL AND length(trim(p_deactivate_cron)) > 0 THEN
      v_cmd_deact := format(
        $c$SELECT net.http_post(
          url := %L,
          headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', %L),
          body := '{"action":"deactivate"}'::jsonb
        );$c$,
        p_url, p_secret
      );
      PERFORM cron.schedule('banner-drops-takeover-deactivate', p_deactivate_cron, v_cmd_deact);
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_get_takeover_schedule() FROM public;
REVOKE ALL ON FUNCTION public.admin_set_takeover_schedule(boolean, text, text, integer, integer, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.admin_get_takeover_schedule() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_takeover_schedule(boolean, text, text, integer, integer, text, text) TO authenticated;
