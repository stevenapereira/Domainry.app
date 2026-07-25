INSERT INTO public.platform_settings (key, value)
VALUES ('rdap_registered_at_ttl_hours', '720'::jsonb)
ON CONFLICT (key) DO NOTHING;