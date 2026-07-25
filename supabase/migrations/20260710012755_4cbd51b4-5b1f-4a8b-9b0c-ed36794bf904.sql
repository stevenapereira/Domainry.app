
-- Tighten bid INSERT: bidder must be self AND auction must be open
DROP POLICY IF EXISTS "Users place own bids" ON public.bids;
CREATE POLICY "Users place own bids"
ON public.bids
FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() = bidder_id
  AND EXISTS (
    SELECT 1
    FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
    WHERE a.id = bids.auction_id
      AND a.ended = false
      AND a.ends_at > now()
      AND (a.starts_at IS NULL OR a.starts_at <= now())
      AND l.status = 'active'
      AND l.seller_id <> auth.uid()
  )
);

-- Tighten buyer UPDATE on offers: only pending/countered offers can be withdrawn by buyer
DROP POLICY IF EXISTS "Buyers withdraw own offers" ON public.offers;
CREATE POLICY "Buyers withdraw own offers"
ON public.offers
FOR UPDATE
TO authenticated
USING (
  auth.uid() = buyer_id
  AND status IN ('pending'::offer_status, 'countered'::offer_status)
)
WITH CHECK (
  auth.uid() = buyer_id
  AND status = 'withdrawn'::offer_status
);
