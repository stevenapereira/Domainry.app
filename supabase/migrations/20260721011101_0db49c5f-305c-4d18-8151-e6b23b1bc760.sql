
ALTER TABLE public.drop_source_settings
  ADD COLUMN IF NOT EXISTS credentials jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Restrict the credentials/config columns to admins only. RLS already
-- gates the table to admins, but revoke direct column access for anon
-- to make the intent explicit.
REVOKE ALL ON public.drop_source_settings FROM anon;

COMMENT ON COLUMN public.drop_source_settings.credentials IS
  'Per-source API credentials (jsonb). Admin-only. For production, prefer the Secrets store — this column is for admin-managed non-secret bootstrap values.';
COMMENT ON COLUMN public.drop_source_settings.config IS
  'Per-source non-secret config (jsonb): endpoint overrides, sandbox flag, per-source rate caps, etc.';

-- Seed defaults for each known source if the row doesn't exist yet.
INSERT INTO public.drop_source_settings (source, enabled, notes, credentials, config)
VALUES
  ('dynadot',           false, 'Public marketplace + expired auctions', '{}'::jsonb, '{"sandbox": false}'::jsonb),
  ('godaddy_auctions',  false, 'Auctions catalog (expiring / closeouts / 7-day)', '{}'::jsonb, '{"sandbox": false}'::jsonb),
  ('sav',               false, 'Marketplace + expired-drop auctions', '{}'::jsonb, '{"sandbox": false}'::jsonb),
  ('czds',              false, 'ICANN zone file access — requires per-TLD approval', '{}'::jsonb, '{"sandbox": false}'::jsonb)
ON CONFLICT (source) DO NOTHING;
