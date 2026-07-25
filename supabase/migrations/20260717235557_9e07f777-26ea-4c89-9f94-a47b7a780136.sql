
CREATE TABLE public.membership_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  tagline text,
  price_cents integer NOT NULL DEFAULT 0,
  closing_fee_bps integer NOT NULL DEFAULT 1000,
  can_sell boolean NOT NULL DEFAULT true,
  can_rent boolean NOT NULL DEFAULT true,
  can_auction boolean NOT NULL DEFAULT true,
  show_in_browse boolean NOT NULL DEFAULT true,
  show_on_home boolean NOT NULL DEFAULT false,
  max_active_listings integer,
  perk_priority_support boolean NOT NULL DEFAULT false,
  perk_editorial_curation boolean NOT NULL DEFAULT false,
  perk_verified_badge boolean NOT NULL DEFAULT false,
  feature_bullets jsonb NOT NULL DEFAULT '[]'::jsonb,
  most_popular boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  published boolean NOT NULL DEFAULT true,
  stripe_product_id text,
  stripe_price_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.membership_tiers TO anon, authenticated;
GRANT ALL ON public.membership_tiers TO service_role;
ALTER TABLE public.membership_tiers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read published tiers" ON public.membership_tiers FOR SELECT
  USING (published = true OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admins manage tiers" ON public.membership_tiers FOR ALL
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_membership_tiers_updated BEFORE UPDATE ON public.membership_tiers
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.promotion_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  price_cents integer NOT NULL DEFAULT 0,
  duration_days integer NOT NULL DEFAULT 7,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  stripe_product_id text,
  stripe_price_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.promotion_addons TO anon, authenticated;
GRANT ALL ON public.promotion_addons TO service_role;
ALTER TABLE public.promotion_addons ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read active addons" ON public.promotion_addons FOR SELECT
  USING (active = true OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admins manage addons" ON public.promotion_addons FOR ALL
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_promotion_addons_updated BEFORE UPDATE ON public.promotion_addons
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.user_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tier_id uuid NOT NULL REFERENCES public.membership_tiers(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active',
  stripe_subscription_id text,
  stripe_customer_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'sandbox',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, environment)
);
GRANT SELECT, INSERT, UPDATE ON public.user_memberships TO authenticated;
GRANT ALL ON public.user_memberships TO service_role;
ALTER TABLE public.user_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own membership visible" ON public.user_memberships FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admins manage memberships" ON public.user_memberships FOR ALL
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_user_memberships_updated BEFORE UPDATE ON public.user_memberships
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.listing_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  addon_slug text NOT NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  stripe_payment_intent_id text,
  stripe_session_id text,
  environment text NOT NULL DEFAULT 'sandbox',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_listing_promotions_listing ON public.listing_promotions(listing_id);
CREATE INDEX idx_listing_promotions_addon_ends ON public.listing_promotions(addon_slug, ends_at);
GRANT SELECT ON public.listing_promotions TO anon, authenticated;
GRANT INSERT ON public.listing_promotions TO authenticated;
GRANT ALL ON public.listing_promotions TO service_role;
ALTER TABLE public.listing_promotions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone reads promotions" ON public.listing_promotions FOR SELECT USING (true);
CREATE POLICY "owner inserts own listing promotion" ON public.listing_promotions FOR INSERT
  WITH CHECK (auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.listings l WHERE l.id = listing_id AND l.seller_id = auth.uid()
  ));
CREATE POLICY "admins manage promotions" ON public.listing_promotions FOR ALL
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.seller_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'verified_seller',
  status text NOT NULL DEFAULT 'active',
  current_period_end timestamptz,
  stripe_subscription_id text,
  environment text NOT NULL DEFAULT 'sandbox',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, environment)
);
GRANT SELECT ON public.seller_badges TO anon, authenticated;
GRANT ALL ON public.seller_badges TO service_role;
ALTER TABLE public.seller_badges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public reads badges" ON public.seller_badges FOR SELECT USING (true);
CREATE POLICY "admins manage badges" ON public.seller_badges FOR ALL
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_seller_badges_updated BEFORE UPDATE ON public.seller_badges
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.membership_tiers
  (slug, name, tagline, price_cents, closing_fee_bps, can_sell, can_rent, can_auction,
   show_in_browse, show_on_home, max_active_listings,
   perk_priority_support, perk_editorial_curation, perk_verified_badge,
   feature_bullets, most_popular, sort_order, published)
VALUES
  ('consignor','Consignor','Standard placement',0,1000,true,true,true,true,false,NULL,
   false,false,false,
   '["Unlimited listings","Buy / Rent / Auction","DNS-verified profile","10% closing fee"]'::jsonb,
   false,100,true),
  ('broker','Broker','Priority placement',2900,700,true,true,true,true,true,NULL,
   true,true,false,
   '["Everything in Consignor","Featured in browse","Editorial curation","7% closing fee"]'::jsonb,
   true,200,true),
  ('house','House','Portfolio owners',0,500,true,true,true,true,true,NULL,
   true,true,true,
   '["50+ domain portfolios","Dedicated account rep","White-glove transfer","5% closing fee"]'::jsonb,
   false,300,true);

INSERT INTO public.promotion_addons
  (slug, name, description, price_cents, duration_days, active, sort_order, metadata)
VALUES
  ('browse_bump_7d','Browse bump (7 days)','Pin your listing to the top of the browse page for 7 days.',1000,7,true,100,'{"pins_in":"browse"}'::jsonb),
  ('home_bump_7d','Home page bump (7 days)','Feature your listing in the home page hero rotation for 7 days.',1000,7,true,200,'{"pins_in":"home"}'::jsonb),
  ('combo_bump_7d','Combo bump (7 days)','Browse + home page featured placement for 7 days.',1500,7,true,300,'{"pins_in":"browse+home"}'::jsonb),
  ('featured_highlight_7d','Featured card highlight (7 days)','Gold border and "Featured" chip on your listing card.',1000,7,true,400,'{"visual":"gold_border"}'::jsonb),
  ('top_of_search_7d','Top-of-search pin (7 days)','Pinned above other results on browse and auctions.',1500,7,true,500,'{"pins_in":"search"}'::jsonb),
  ('verified_seller_monthly','Verified seller badge (monthly)','Trust badge displayed on your profile and listings. Requires DNS + identity verification.',800,30,true,600,'{"kind":"subscription"}'::jsonb),
  ('extended_duration_30d','Extended listing (+30 days)','Keep an expired listing live for another 30 days.',500,30,true,700,'{}'::jsonb),
  ('extended_duration_60d','Extended listing (+60 days)','Keep an expired listing live for another 60 days.',900,60,true,800,'{}'::jsonb),
  ('extended_duration_90d','Extended listing (+90 days)','Keep an expired listing live for another 90 days.',1300,90,true,900,'{}'::jsonb);
