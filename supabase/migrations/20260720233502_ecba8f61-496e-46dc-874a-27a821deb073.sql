
-- Idempotency storage for place_bid retries.
CREATE TABLE IF NOT EXISTS public.bid_idempotency (
  key uuid PRIMARY KEY,
  bidder_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auction_id uuid NOT NULL REFERENCES public.auctions(id) ON DELETE CASCADE,
  result jsonb,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.bid_idempotency TO authenticated;
GRANT ALL ON public.bid_idempotency TO service_role;

ALTER TABLE public.bid_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Bidders view own idempotency keys" ON public.bid_idempotency;
CREATE POLICY "Bidders view own idempotency keys"
  ON public.bid_idempotency FOR SELECT TO authenticated
  USING (bidder_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_bid_idempotency_created ON public.bid_idempotency(created_at);
CREATE INDEX IF NOT EXISTS idx_bid_idempotency_bidder ON public.bid_idempotency(bidder_id, created_at DESC);

-- Replace place_bid with an idempotency-aware variant. We must DROP the old
-- signature first because the argument list changes.
DROP FUNCTION IF EXISTS public.place_bid(uuid, numeric, numeric);
DROP FUNCTION IF EXISTS public.place_bid(uuid, numeric, numeric, uuid);

CREATE OR REPLACE FUNCTION public.place_bid(
  p_auction_id uuid,
  p_amount numeric,
  p_max_amount numeric DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auction public.auctions;
  v_listing public.listings;
  v_min_next numeric;
  v_new_current numeric;
  v_new_bidder uuid;
  v_extended boolean := false;
  v_other_max numeric;
  v_other_bidder uuid;
  v_prev_bidder uuid;
  v_reserve numeric;
  v_idem public.bid_idempotency;
  v_inserted boolean := false;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- ---------- Idempotency short-circuit ----------
  -- If the caller supplied a key, reserve it up-front. This serializes
  -- concurrent retries of the same request: the first transaction inserts
  -- the placeholder row and holds a row lock until COMMIT; any concurrent
  -- transaction with the same key blocks on the SELECT ... FOR UPDATE below
  -- and, on wakeup, sees the finalized result and returns it verbatim.
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.bid_idempotency(key, bidder_id, auction_id)
      VALUES (p_idempotency_key, v_uid, p_auction_id)
      ON CONFLICT (key) DO NOTHING;
    -- Read back whichever row is now authoritative.
    SELECT * INTO v_idem FROM public.bid_idempotency
      WHERE key = p_idempotency_key
      FOR UPDATE;

    -- A key belongs to exactly one bidder. Rejecting reuse across bidders
    -- prevents one user from replaying another user's outcome.
    IF v_idem.bidder_id <> v_uid THEN
      RAISE EXCEPTION 'Idempotency key belongs to another bidder' USING ERRCODE = '42501';
    END IF;
    -- Keys are also scoped to a single auction so a client can't accidentally
    -- reuse yesterday's key on a different lot.
    IF v_idem.auction_id <> p_auction_id THEN
      RAISE EXCEPTION 'Idempotency key already used for a different auction';
    END IF;

    IF v_idem.completed_at IS NOT NULL AND v_idem.result IS NOT NULL THEN
      -- Prior attempt finished successfully; return that same outcome.
      RETURN v_idem.result || jsonb_build_object('idempotent_replay', true);
    END IF;

    -- We are the transaction that reserved the key. Fall through to do the
    -- real work; on COMMIT we will populate result + completed_at.
    v_inserted := true;
  END IF;

  -- lock auction row
  SELECT * INTO v_auction FROM public.auctions WHERE id = p_auction_id FOR UPDATE;
  IF v_auction.id IS NULL THEN
    RAISE EXCEPTION 'Auction not found';
  END IF;

  SELECT * INTO v_listing FROM public.listings WHERE id = v_auction.listing_id;
  IF v_listing.seller_id = v_uid THEN
    RAISE EXCEPTION 'Cannot bid on your own auction';
  END IF;

  IF v_auction.ended OR v_auction.state IN ('ended_sold','ended_no_reserve','ended_unpaid','canceled') THEN
    RAISE EXCEPTION 'Auction is closed';
  END IF;
  IF v_auction.starts_at IS NOT NULL AND v_auction.starts_at > now() THEN
    RAISE EXCEPTION 'Auction has not started';
  END IF;
  IF v_auction.ends_at <= now() THEN
    RAISE EXCEPTION 'Auction has ended';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bidder_bans b
    WHERE b.user_id = v_uid AND (b.auction_id IS NULL OR b.auction_id = p_auction_id)
  ) THEN
    RAISE EXCEPTION 'You are banned from bidding';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Bid amount must be positive';
  END IF;
  IF p_max_amount IS NOT NULL AND p_max_amount < p_amount THEN
    RAISE EXCEPTION 'Max bid cannot be less than bid amount';
  END IF;

  IF v_auction.current_bid IS NULL THEN
    v_min_next := v_auction.starting_bid;
  ELSE
    v_min_next := v_auction.current_bid + v_auction.min_increment;
  END IF;

  IF p_amount < v_min_next THEN
    RAISE EXCEPTION 'Bid must be at least %', v_min_next;
  END IF;

  v_prev_bidder := v_auction.current_bidder_id;
  v_reserve := COALESCE(v_auction.reserve_price, v_listing.reserve_price);

  SELECT MAX(b.max_amount), (ARRAY_AGG(b.bidder_id ORDER BY b.max_amount DESC, b.created_at ASC))[1]
    INTO v_other_max, v_other_bidder
  FROM public.bids b
  WHERE b.auction_id = p_auction_id
    AND b.bidder_id <> v_uid
    AND b.max_amount IS NOT NULL;

  IF v_other_max IS NOT NULL AND v_other_max >= COALESCE(p_max_amount, p_amount) THEN
    v_new_current := LEAST(v_other_max, COALESCE(p_max_amount, p_amount) + v_auction.min_increment);
    v_new_bidder := v_other_bidder;
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_uid, p_amount, p_max_amount, false);
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_other_bidder, v_new_current, v_other_max, true);
  ELSE
    IF v_other_max IS NOT NULL THEN
      v_new_current := LEAST(COALESCE(p_max_amount, p_amount), v_other_max + v_auction.min_increment);
    ELSE
      v_new_current := p_amount;
    END IF;
    v_new_bidder := v_uid;
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_uid, v_new_current, p_max_amount, false);
  END IF;

  IF v_auction.ends_at - now() < interval '5 minutes' THEN
    UPDATE public.auctions
       SET ends_at = ends_at + interval '5 minutes',
           extend_count = extend_count + 1,
           last_extended_at = now()
     WHERE id = p_auction_id;
    v_extended := true;
    INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
      VALUES (p_auction_id, 'extended', v_uid, jsonb_build_object('minutes',5));
  END IF;

  UPDATE public.auctions
     SET current_bid = v_new_current,
         current_bidder_id = v_new_bidder,
         bid_count = bid_count + 1,
         reserve_met = (v_reserve IS NULL OR v_new_current >= v_reserve),
         state = 'live'
   WHERE id = p_auction_id;

  INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
    VALUES (p_auction_id, 'bid', v_uid,
      jsonb_build_object('amount', v_new_current, 'max', p_max_amount, 'winner', v_new_bidder));

  IF v_prev_bidder IS NOT NULL AND v_prev_bidder <> v_new_bidder THEN
    PERFORM public._auction_notify(v_prev_bidder, p_auction_id, v_auction.listing_id,
      'outbid', 'You have been outbid',
      format('Your bid on %s was topped. New price: %s', v_listing.domain, v_new_current),
      jsonb_build_object('amount', v_new_current));
  END IF;

  v_result := jsonb_build_object(
    'ok', true,
    'current_bid', v_new_current,
    'current_bidder_id', v_new_bidder,
    'extended', v_extended,
    'reserve_met', (v_reserve IS NULL OR v_new_current >= v_reserve)
  );

  -- Persist the outcome under the caller's idempotency key so any future
  -- retry (same key, same bidder, same auction) returns this exact result
  -- instead of re-running the workflow.
  IF v_inserted THEN
    UPDATE public.bid_idempotency
       SET result = v_result,
           completed_at = now()
     WHERE key = p_idempotency_key;
  END IF;

  -- Best-effort retention: prune keys older than 24h. Kept inline so no
  -- extra cron job is required and the table stays bounded even without
  -- one. Failures here must not fail the bid.
  BEGIN
    DELETE FROM public.bid_idempotency
     WHERE created_at < now() - interval '24 hours';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.place_bid(uuid, numeric, numeric, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_bid(uuid, numeric, numeric, uuid) TO authenticated;
