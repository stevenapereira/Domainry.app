
CREATE OR REPLACE FUNCTION public.get_cron_health()
RETURNS TABLE (
  jobid bigint,
  jobname text,
  schedule text,
  active boolean,
  command text,
  last_start timestamptz,
  last_end timestamptz,
  last_status text,
  last_return_message text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, cron
AS $$
  SELECT
    j.jobid,
    j.jobname,
    j.schedule,
    j.active,
    j.command,
    lr.start_time,
    lr.end_time,
    lr.status,
    lr.return_message
  FROM cron.job j
  LEFT JOIN LATERAL (
    SELECT d.start_time, d.end_time, d.status, d.return_message
    FROM cron.job_run_details d
    WHERE d.jobid = j.jobid
    ORDER BY d.start_time DESC
    LIMIT 1
  ) lr ON true
  ORDER BY j.jobid;
$$;

REVOKE ALL ON FUNCTION public.get_cron_health() FROM public;
GRANT EXECUTE ON FUNCTION public.get_cron_health() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_recent_http_responses(p_limit int DEFAULT 20)
RETURNS TABLE (id bigint, status_code int, error_msg text, created timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, net
AS $$
  SELECT r.id, r.status_code, r.error_msg, r.created
  FROM net._http_response r
  ORDER BY r.created DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 200);
$$;

REVOKE ALL ON FUNCTION public.get_recent_http_responses(int) FROM public;
GRANT EXECUTE ON FUNCTION public.get_recent_http_responses(int) TO authenticated, service_role;
