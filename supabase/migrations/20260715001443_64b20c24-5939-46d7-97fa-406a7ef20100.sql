
REVOKE SELECT ON public.listings FROM anon;
GRANT SELECT (
  id, seller_id, domain, tld, slug, listing_type, status, verification,
  description, category, buy_price, monthly_price, reserve_price, currency,
  allow_offers, featured, view_count, created_at, updated_at
) ON public.listings TO anon;
