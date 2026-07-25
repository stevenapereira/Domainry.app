
CREATE TABLE IF NOT EXISTS public.feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  label text NOT NULL,
  description text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);

GRANT SELECT ON public.feature_flags TO anon, authenticated;
GRANT ALL ON public.feature_flags TO service_role;

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "feature_flags readable by everyone"
  ON public.feature_flags FOR SELECT
  USING (true);

CREATE POLICY "feature_flags admin insert"
  ON public.feature_flags FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "feature_flags admin update"
  ON public.feature_flags FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "feature_flags admin delete"
  ON public.feature_flags FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.feature_flags (key, enabled, label, description) VALUES
  ('signups_enabled', true, 'User sign-ups', 'Allow new users to create accounts. When off, sign-up forms are blocked.'),
  ('listings_create_enabled', true, 'New listings (Buy/Rent/Auction)', 'Allow sellers to create new marketplace listings.'),
  ('bidding_enabled', true, 'Auction bidding', 'Allow buyers to place bids on active auctions.'),
  ('offers_enabled', true, 'Offers on listings', 'Allow buyers to submit offers to sellers.'),
  ('messaging_enabled', true, 'Buyer/seller messaging', 'Allow inbox messages between users.'),
  ('advertise_enabled', true, 'Advertise-my-domain flow', 'Allow external owners to submit domains for rental via /advertise.'),
  ('checkout_enabled', true, 'Checkout & payments', 'Allow Stripe checkout for purchases, rentals and bumps.'),
  ('browse_enabled', true, 'Public browse marketplace', 'Show the /browse marketplace publicly.'),
  ('auctions_page_enabled', true, 'Public auctions page', 'Show the /auctions page publicly.')
ON CONFLICT (key) DO NOTHING;
