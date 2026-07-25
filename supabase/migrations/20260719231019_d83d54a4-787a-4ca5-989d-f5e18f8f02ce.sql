
CREATE OR REPLACE FUNCTION public.admin_set_backup_cron(p_enabled boolean, p_schedule text, p_hook_url text, p_secret text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','cron'
AS $function$
DECLARE
  v_cmd text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF p_hook_url IS NULL OR length(trim(p_hook_url)) = 0 THEN
    RAISE EXCEPTION 'Hook URL required';
  END IF;
  IF p_secret IS NULL OR length(trim(p_secret)) = 0 THEN
    RAISE EXCEPTION 'Secret required';
  END IF;

  PERFORM cron.unschedule('backup-scheduled')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'backup-scheduled');

  IF p_enabled THEN
    IF p_schedule IS NULL OR length(trim(p_schedule)) = 0 THEN
      RAISE EXCEPTION 'Schedule required when enabled';
    END IF;
    v_cmd := format(
      $c$SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', %L),
        body := '{}'::jsonb
      );$c$,
      p_hook_url, p_secret
    );
    PERFORM cron.schedule('backup-scheduled', p_schedule, v_cmd);
  END IF;

  RETURN jsonb_build_object('ok', true, 'enabled', p_enabled, 'schedule', p_schedule);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_backup_cron(boolean, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_backup_cron(boolean, text, text, text) TO authenticated;
