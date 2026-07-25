
CREATE OR REPLACE FUNCTION public.get_cron_job_active(p_job_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_active boolean;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  SELECT active INTO v_active FROM cron.job WHERE jobname = p_job_name LIMIT 1;
  RETURN v_active;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_cron_job_active(p_job_name text, p_active boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE
  v_jobid bigint;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = p_job_name LIMIT 1;
  IF v_jobid IS NULL THEN
    RAISE EXCEPTION 'Cron job % not found', p_job_name;
  END IF;
  PERFORM cron.alter_job(job_id := v_jobid, active := p_active);
  RETURN p_active;
END;
$$;

REVOKE ALL ON FUNCTION public.get_cron_job_active(text) FROM public;
REVOKE ALL ON FUNCTION public.set_cron_job_active(text, boolean) FROM public;
GRANT EXECUTE ON FUNCTION public.get_cron_job_active(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_cron_job_active(text, boolean) TO authenticated;
