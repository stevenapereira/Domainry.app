SELECT cron.unschedule('check-drops-availability');
SELECT cron.schedule(
  'check-drops-availability',
  '*/30 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://domainry.lovable.app/api/public/hooks/check-drops-availability?limit=40',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-cron-secret','7b2f960f2f9c65fac44b39234a9f69ad77b5c462ad57b3857394c73012055b72'
    ),
    body := '{}'::jsonb
  );
  $$
);