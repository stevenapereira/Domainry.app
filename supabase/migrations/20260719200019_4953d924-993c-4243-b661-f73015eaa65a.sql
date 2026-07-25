-- Re-assert bidder identity revokes on public.auctions (idempotent; safe if already applied)
REVOKE SELECT (winner_id, current_bidder_id, second_chance_bidder_id, canceled_by)
  ON public.auctions FROM anon;

-- Hard-error anon on tables that only ever serve authenticated participants.
-- Each table's RLS policies are scoped to {authenticated}; without a table-level
-- SELECT grant, anon requests return 42501 instead of a silently empty array.
REVOKE SELECT ON public.bids                  FROM anon;
REVOKE SELECT ON public.auction_events        FROM anon;
REVOKE SELECT ON public.auction_notifications FROM anon;
REVOKE SELECT ON public.bidder_bans           FROM anon;

-- Ensure authenticated + service_role retain full access (idempotent).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bids                  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auction_events        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auction_notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bidder_bans           TO authenticated;

GRANT ALL ON public.bids                  TO service_role;
GRANT ALL ON public.auction_events        TO service_role;
GRANT ALL ON public.auction_notifications TO service_role;
GRANT ALL ON public.bidder_bans           TO service_role;