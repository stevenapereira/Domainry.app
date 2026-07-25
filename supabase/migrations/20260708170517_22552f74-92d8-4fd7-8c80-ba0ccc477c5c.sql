
-- Restrict bids read access
DROP POLICY IF EXISTS "Bids public read" ON public.bids;

CREATE POLICY "Bids visible to participants"
ON public.bids
FOR SELECT
TO authenticated
USING (
  bidder_id = auth.uid()
  OR has_role(auth.uid(), 'admin'::app_role)
  OR EXISTS (
    SELECT 1 FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
    WHERE a.id = bids.auction_id
      AND (l.seller_id = auth.uid() OR a.current_bidder_id = auth.uid())
  )
);

-- Remove overly-permissive dropped_domains policy
DROP POLICY IF EXISTS "Anyone can view dropped domains" ON public.dropped_domains;
