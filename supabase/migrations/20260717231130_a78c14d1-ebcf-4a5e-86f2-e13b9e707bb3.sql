
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auctions TO authenticated;
GRANT SELECT ON public.auctions TO anon;
GRANT ALL ON public.auctions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.bids TO authenticated;
GRANT SELECT ON public.bids TO anon;
GRANT ALL ON public.bids TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.auction_events TO authenticated;
GRANT ALL ON public.auction_events TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.auction_notifications TO authenticated;
GRANT ALL ON public.auction_notifications TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.bidder_bans TO authenticated;
GRANT ALL ON public.bidder_bans TO service_role;
