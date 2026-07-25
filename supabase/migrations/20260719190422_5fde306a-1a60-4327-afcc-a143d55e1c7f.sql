-- Revoke anon read access on bidder identity columns of auctions.
-- Column-level revokes require dropping the table-level SELECT grant and
-- re-granting SELECT only on the safe columns.
REVOKE SELECT ON public.auctions FROM anon;
GRANT SELECT (
  id, listing_id, starts_at, ends_at, starting_bid, current_bid,
  min_increment, bid_count, ended, created_at, updated_at, timezone,
  reserve_price, extend_count, last_extended_at, reserve_met,
  payment_deadline_at, paid_at, second_chance_offered_at, state,
  canceled_reason
) ON public.auctions TO anon;
-- authenticated keeps full SELECT (RLS still applies via existing policies).