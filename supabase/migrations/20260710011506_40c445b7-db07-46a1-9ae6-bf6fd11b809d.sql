
-- Restrict buyer UPDATE to withdrawing only; forbid buyers self-accepting/countering
DROP POLICY IF EXISTS "Buyers update own offers" ON public.offers;
CREATE POLICY "Buyers withdraw own offers" ON public.offers
FOR UPDATE
USING (auth.uid() = buyer_id)
WITH CHECK (auth.uid() = buyer_id AND status = 'withdrawn');

-- Restrict seller UPDATE with WITH CHECK to legitimate response statuses
DROP POLICY IF EXISTS "Sellers respond to offers" ON public.offers;
CREATE POLICY "Sellers respond to offers" ON public.offers
FOR UPDATE
USING (EXISTS (SELECT 1 FROM public.listings l WHERE l.id = offers.listing_id AND l.seller_id = auth.uid()))
WITH CHECK (
  EXISTS (SELECT 1 FROM public.listings l WHERE l.id = offers.listing_id AND l.seller_id = auth.uid())
  AND status IN ('accepted','declined','countered')
);
