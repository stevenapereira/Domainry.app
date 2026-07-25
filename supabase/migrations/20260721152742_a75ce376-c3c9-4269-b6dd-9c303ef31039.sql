-- Hide sponsor payout fields from anon on homepage_banner_slots.
-- The public SELECT policy stays intact (active slots are readable) but
-- column-level privileges block anon from reading account_name / account_number.
REVOKE SELECT ON public.homepage_banner_slots FROM anon;
GRANT SELECT (
  id, domain, label_price, currency, label_kind, cta_url,
  starts_at, ends_at, is_paid, glow, sort_order, source,
  logo_url, brand_color, color_source, duration_days, status,
  created_at, updated_at
) ON public.homepage_banner_slots TO anon;