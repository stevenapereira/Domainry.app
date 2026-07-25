ALTER TABLE public.backup_progress
  ADD COLUMN IF NOT EXISTS processed_objects integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_objects integer NOT NULL DEFAULT 0;

ALTER TABLE public.restore_progress
  ADD COLUMN IF NOT EXISTS processed_objects integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_objects integer NOT NULL DEFAULT 0;

ALTER TABLE public.backup_event_log
  ADD COLUMN IF NOT EXISTS processed_objects integer,
  ADD COLUMN IF NOT EXISTS total_objects integer;