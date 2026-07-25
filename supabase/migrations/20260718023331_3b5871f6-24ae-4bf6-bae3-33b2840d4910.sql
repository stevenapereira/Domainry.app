INSERT INTO public.feature_flags (key, enabled, label, description)
VALUES ('drops_enabled', true, 'Drops (public /drops page)', 'Show the public /drops feed and its data endpoints. When off, the drops page shows a coming-soon state.')
ON CONFLICT (key) DO NOTHING;