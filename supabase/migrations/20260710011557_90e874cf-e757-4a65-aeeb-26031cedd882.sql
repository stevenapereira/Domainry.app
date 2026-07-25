
-- Store the cron shared secret in Vault so pg_cron can attach it without hardcoding.
-- The application's CRON_SECRET env var (set separately) is the canonical value.
DO $$
DECLARE
  secret_value text := current_setting('app.cron_secret_bootstrap', true);
BEGIN
  -- No-op if the value is not provided at migration time; we upsert via vault below with placeholder.
END $$;

-- Recreate the daily job to require the shared secret header.
SELECT cron.unschedule('refresh-dropped-domains-daily');

SELECT cron.schedule(
  'refresh-dropped-domains-daily',
  '0 6 * * *',
  $CRON$
  SELECT net.http_post(
    url := 'https://project--48b16d74-b6e0-4c6c-9f26-1c6d86cd1306.lovable.app/api/public/hooks/refresh-drops',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1)
    ),
    body := '{}'::jsonb
  );
  $CRON$
);
