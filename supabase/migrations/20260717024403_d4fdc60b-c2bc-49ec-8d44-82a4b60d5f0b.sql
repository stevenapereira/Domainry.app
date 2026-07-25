
-- 1) spam_keywords: remove authenticated SELECT; only admins can read.
DROP POLICY IF EXISTS "authenticated read keywords" ON public.spam_keywords;

CREATE POLICY "admins read keywords"
ON public.spam_keywords
FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));

-- 2) dropped_domains: restrict anon column access to non-internal fields.
REVOKE SELECT ON public.dropped_domains FROM anon;
GRANT SELECT (
  id, domain, tld, length, score, source, is_dictionary_word,
  seen_at, created_at, status, registrar, affiliate_override_url,
  valuation_auction, valuation_marketplace, valuation_brokerage,
  valuation_updated_at, is_available, is_premium, premium_price_usd,
  availability_checked_at, taken_at, style_override, registered_at,
  registered_at_source, registered_at_fetched_at
) ON public.dropped_domains TO anon;
