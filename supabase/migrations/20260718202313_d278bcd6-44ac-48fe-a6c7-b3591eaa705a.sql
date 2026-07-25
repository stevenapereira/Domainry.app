
ALTER TABLE public.homepage_banner_slots
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS owner_id uuid,
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS brand_color text,
  ADD COLUMN IF NOT EXISTS color_source text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS duration_days integer,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';

-- Settings
INSERT INTO public.platform_settings(key, value)
VALUES
  ('banner_style_variant', to_jsonb('ticker'::text)),
  ('banner_disabled_paths', to_jsonb(ARRAY['/admin','/checkout','/auth','/reset-password']))
ON CONFLICT (key) DO NOTHING;

-- Feature flag
INSERT INTO public.feature_flags(key, enabled, label, description)
VALUES ('banner_enabled', true, 'Top promo banner', 'Rotating site-wide top banner for paid domain promotions and drops.')
ON CONFLICT (key) DO NOTHING;
