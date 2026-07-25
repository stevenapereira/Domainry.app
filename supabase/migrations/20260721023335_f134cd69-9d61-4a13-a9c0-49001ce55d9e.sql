
ALTER TABLE public.drop_source_runs
  ADD COLUMN IF NOT EXISTS stage TEXT,
  ADD COLUMN IF NOT EXISTS stage_detail TEXT,
  ADD COLUMN IF NOT EXISTS progress_current INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS progress_total INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stage_updated_at TIMESTAMPTZ DEFAULT now();

ALTER TABLE public.drop_source_runs REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'drop_source_runs'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.drop_source_runs';
  END IF;
END $$;
