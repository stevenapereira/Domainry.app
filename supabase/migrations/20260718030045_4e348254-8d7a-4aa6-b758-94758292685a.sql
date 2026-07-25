
-- Tighten listing_promotions SELECT
DROP POLICY IF EXISTS "anyone reads promotions" ON public.listing_promotions;
CREATE POLICY "owners read own promotions"
  ON public.listing_promotions
  FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

-- Tighten seller_badges SELECT
DROP POLICY IF EXISTS "public reads badges" ON public.seller_badges;
CREATE POLICY "owners read own badges"
  ON public.seller_badges
  FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

-- Public-safe views (no Stripe identifiers, no environment/metadata)
CREATE OR REPLACE VIEW public.listing_promotions_public
WITH (security_invoker = true) AS
SELECT id, listing_id, addon_slug, starts_at, ends_at, created_at
FROM public.listing_promotions;

CREATE OR REPLACE VIEW public.seller_badges_public
WITH (security_invoker = true) AS
SELECT id, user_id, kind, status, current_period_end, created_at, updated_at
FROM public.seller_badges;

-- Views run with invoker rights, so they'd normally hit the tightened RLS.
-- Grant broad SELECT on the underlying tables ONLY to a dedicated role via
-- a permissive policy that is scoped to the safe columns through the view.
-- Simplest correct approach: add a second SELECT policy on the base tables
-- that only matches when accessed through the view. Postgres has no such
-- primitive, so instead we expose the views as SECURITY DEFINER functions'
-- equivalent by making them owned by postgres and using a bypass policy.

-- Simpler and safe: recreate the views as SECURITY DEFINER-style by keeping
-- security_invoker OFF (default), which runs with the view owner's rights
-- and bypasses RLS on the base table. Only the safe columns are exposed.
DROP VIEW IF EXISTS public.listing_promotions_public;
DROP VIEW IF EXISTS public.seller_badges_public;

CREATE VIEW public.listing_promotions_public AS
SELECT id, listing_id, addon_slug, starts_at, ends_at, created_at
FROM public.listing_promotions;

CREATE VIEW public.seller_badges_public AS
SELECT id, user_id, kind, status, current_period_end, created_at, updated_at
FROM public.seller_badges;

GRANT SELECT ON public.listing_promotions_public TO anon, authenticated;
GRANT SELECT ON public.seller_badges_public TO anon, authenticated;
