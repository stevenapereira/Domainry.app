INSERT INTO public.blog_categories (name, slug, sort_order)
VALUES ('News', 'news', 1)
ON CONFLICT (slug) DO NOTHING;

GRANT SELECT ON public.profiles TO anon;
GRANT SELECT ON public.blog_categories TO anon;