GRANT SELECT ON public.membership_tiers TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.membership_tiers TO authenticated;
GRANT ALL ON public.membership_tiers TO service_role;

GRANT SELECT ON public.promotion_addons TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promotion_addons TO authenticated;
GRANT ALL ON public.promotion_addons TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_memberships TO authenticated;
GRANT ALL ON public.user_memberships TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.listing_promotions TO authenticated;
GRANT ALL ON public.listing_promotions TO service_role;