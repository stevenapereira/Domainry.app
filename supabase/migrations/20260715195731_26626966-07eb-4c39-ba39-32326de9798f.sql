
INSERT INTO public.platform_settings (key, value)
VALUES
  ('rdap_stale_minutes', to_jsonb(20)),
  ('rdap_registered_at_ttl_hours', to_jsonb(720))
ON CONFLICT (key) DO NOTHING;
