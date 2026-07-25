GRANT SELECT ON public.dropped_domains TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dropped_domains TO authenticated;
GRANT ALL ON public.dropped_domains TO service_role;