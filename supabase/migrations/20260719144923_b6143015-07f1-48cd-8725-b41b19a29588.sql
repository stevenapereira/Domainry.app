
CREATE OR REPLACE FUNCTION public.get_cron_activity(p_hours integer DEFAULT 168)
RETURNS TABLE(
  jobid bigint,
  jobname text,
  schedule text,
  active boolean,
  runs_24h bigint,
  succeeded_24h bigint,
  failed_24h bigint,
  avg_ms_24h numeric,
  max_ms_24h numeric,
  runs_window bigint,
  succeeded_window bigint,
  failed_window bigint,
  avg_ms_window numeric,
  max_ms_window numeric,
  last_start timestamptz,
  last_end timestamptz,
  last_status text,
  last_return_message text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, cron
AS $$
  WITH runs AS (
    SELECT d.jobid, d.start_time, d.end_time, d.status, d.return_message,
      EXTRACT(EPOCH FROM (d.end_time - d.start_time)) * 1000.0 AS ms
    FROM cron.job_run_details d
    WHERE d.start_time > now() - make_interval(hours => GREATEST(p_hours, 24))
  ),
  agg AS (
    SELECT j.jobid, j.jobname, j.schedule, j.active,
      COUNT(*) FILTER (WHERE r.start_time > now() - interval '24 hours') AS runs_24h,
      COUNT(*) FILTER (WHERE r.start_time > now() - interval '24 hours' AND r.status = 'succeeded') AS succeeded_24h,
      COUNT(*) FILTER (WHERE r.start_time > now() - interval '24 hours' AND r.status <> 'succeeded' AND r.status IS NOT NULL) AS failed_24h,
      AVG(r.ms) FILTER (WHERE r.start_time > now() - interval '24 hours') AS avg_ms_24h,
      MAX(r.ms) FILTER (WHERE r.start_time > now() - interval '24 hours') AS max_ms_24h,
      COUNT(r.*) AS runs_window,
      COUNT(*) FILTER (WHERE r.status = 'succeeded') AS succeeded_window,
      COUNT(*) FILTER (WHERE r.status <> 'succeeded' AND r.status IS NOT NULL) AS failed_window,
      AVG(r.ms) AS avg_ms_window,
      MAX(r.ms) AS max_ms_window
    FROM cron.job j
    LEFT JOIN runs r ON r.jobid = j.jobid
    GROUP BY j.jobid, j.jobname, j.schedule, j.active
  ),
  latest AS (
    SELECT DISTINCT ON (d.jobid) d.jobid, d.start_time, d.end_time, d.status, d.return_message
    FROM cron.job_run_details d
    ORDER BY d.jobid, d.start_time DESC
  )
  SELECT a.jobid, a.jobname, a.schedule, a.active,
    a.runs_24h, a.succeeded_24h, a.failed_24h, a.avg_ms_24h, a.max_ms_24h,
    a.runs_window, a.succeeded_window, a.failed_window, a.avg_ms_window, a.max_ms_window,
    l.start_time, l.end_time, l.status, l.return_message
  FROM agg a
  LEFT JOIN latest l ON l.jobid = a.jobid
  ORDER BY a.jobname;
$$;

REVOKE ALL ON FUNCTION public.get_cron_activity(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_cron_activity(integer) TO authenticated, service_role;
