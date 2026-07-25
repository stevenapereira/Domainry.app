CREATE OR REPLACE FUNCTION public.get_favorites_counts(p_listing_ids uuid[])
RETURNS TABLE(listing_id uuid, favorites_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT f.listing_id, COUNT(*)::bigint AS favorites_count
  FROM public.favorites f
  WHERE f.listing_id = ANY(p_listing_ids)
  GROUP BY f.listing_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_favorites_counts(uuid[]) TO anon, authenticated;