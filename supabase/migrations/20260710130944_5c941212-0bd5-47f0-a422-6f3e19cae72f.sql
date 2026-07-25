
ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS first_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS event_created_at timestamptz;

-- Dedupe existing rows before adding the unique index
DELETE FROM public.webhook_events a
USING public.webhook_events b
WHERE a.ctid < b.ctid
  AND a.source = b.source
  AND coalesce(a.environment,'') = coalesce(b.environment,'')
  AND a.event_id IS NOT NULL
  AND a.event_id = b.event_id;

CREATE UNIQUE INDEX IF NOT EXISTS webhook_events_source_env_event_id_key
  ON public.webhook_events (source, environment, event_id)
  WHERE event_id IS NOT NULL;

ALTER TABLE public.rentals
  ADD COLUMN IF NOT EXISTS last_event_at timestamptz;
