CREATE OR REPLACE FUNCTION public.get_sellers_show_in_browse(p_user_ids uuid[])
RETURNS TABLE(user_id uuid, show_in_browse boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ON (m.user_id)
         m.user_id,
         COALESCE(t.show_in_browse, true) AS show_in_browse
  FROM public.user_memberships m
  LEFT JOIN public.membership_tiers t ON t.id = m.tier_id
  WHERE m.user_id = ANY(p_user_ids)
    AND m.status IN ('active','trialing')
  ORDER BY m.user_id, m.updated_at DESC NULLS LAST;
$$;

GRANT EXECUTE ON FUNCTION public.get_sellers_show_in_browse(uuid[]) TO anon, authenticated, service_role;