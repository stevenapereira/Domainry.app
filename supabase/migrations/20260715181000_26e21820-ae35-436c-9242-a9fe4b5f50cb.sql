-- listings: revoke wildcard SELECT and re-grant only non-sensitive columns
REVOKE SELECT ON public.listings FROM anon, authenticated;
GRANT SELECT (
  id, seller_id, domain, tld, slug, listing_type, status, verification,
  description, category, buy_price, monthly_price, reserve_price, currency,
  allow_offers, featured, view_count, created_at, updated_at
) ON public.listings TO anon, authenticated;

-- auctions: revoke wildcard SELECT and re-grant only non-identifying columns
REVOKE SELECT ON public.auctions FROM anon, authenticated;
GRANT SELECT (
  id, listing_id, starts_at, ends_at, starting_bid, current_bid,
  min_increment, bid_count, ended, created_at, updated_at
) ON public.auctions TO anon, authenticated;

-- service_role retains full access for admin/webhook paths
GRANT ALL ON public.listings TO service_role;
GRANT ALL ON public.auctions TO service_role;