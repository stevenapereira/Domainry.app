
DROP VIEW IF EXISTS public.listing_promotions_public;
DROP VIEW IF EXISTS public.seller_badges_public;

-- Safe accessor functions (SECURITY DEFINER, expose only non-sensitive columns)
CREATE OR REPLACE FUNCTION public.get_public_listing_promotions(p_listing_ids uuid[])
RETURNS TABLE (
  id uuid,
  listing_id uuid,
  addon_slug text,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, listing_id, addon_slug, starts_at, ends_at, created_at
  FROM public.listing_promotions
  WHERE listing_id = ANY(p_listing_ids)
    AND ends_at > now();
$$;

CREATE OR REPLACE FUNCTION public.get_public_seller_badges(p_user_ids uuid[])
RETURNS TABLE (
  id uuid,
  user_id uuid,
  kind text,
  status text,
  current_period_end timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, user_id, kind, status, current_period_end
  FROM public.seller_badges
  WHERE user_id = ANY(p_user_ids);
$$;

REVOKE ALL ON FUNCTION public.get_public_listing_promotions(uuid[]) FROM public;
REVOKE ALL ON FUNCTION public.get_public_seller_badges(uuid[]) FROM public;
GRANT EXECUTE ON FUNCTION public.get_public_listing_promotions(uuid[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_seller_badges(uuid[]) TO anon, authenticated;
