
-- =========================================================
-- AUCTION WORKFLOW BACKEND
-- =========================================================

-- ---------- auctions: extend schema ----------
ALTER TABLE public.auctions
  ADD COLUMN IF NOT EXISTS reserve_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS extend_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_extended_at timestamptz,
  ADD COLUMN IF NOT EXISTS reserve_met boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_deadline_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS second_chance_bidder_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS second_chance_offered_at timestamptz,
  ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'scheduled',
  ADD COLUMN IF NOT EXISTS canceled_reason text,
  ADD COLUMN IF NOT EXISTS canceled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'auctions_state_check'
  ) THEN
    ALTER TABLE public.auctions ADD CONSTRAINT auctions_state_check
      CHECK (state IN ('scheduled','live','ended_sold','ended_no_reserve','ended_unpaid','canceled'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_auctions_state ON public.auctions(state);
CREATE INDEX IF NOT EXISTS idx_auctions_ends_at ON public.auctions(ends_at) WHERE ended = false;
CREATE INDEX IF NOT EXISTS idx_auctions_starts_at ON public.auctions(starts_at) WHERE state = 'scheduled';

-- ---------- bids: proxy max ----------
ALTER TABLE public.bids
  ADD COLUMN IF NOT EXISTS max_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS is_auto boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_bids_bidder_max ON public.bids(auction_id, bidder_id, max_amount DESC);

-- ---------- auction_events ----------
CREATE TABLE IF NOT EXISTS public.auction_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auction_id uuid NOT NULL REFERENCES public.auctions(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.auction_events TO authenticated;
GRANT ALL ON public.auction_events TO service_role;
ALTER TABLE public.auction_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Auction events visible to participants" ON public.auction_events;
CREATE POLICY "Auction events visible to participants"
  ON public.auction_events FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(),'admin')
    OR actor_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.auctions a
      JOIN public.listings l ON l.id = a.listing_id
      WHERE a.id = auction_events.auction_id
        AND (l.seller_id = auth.uid() OR a.current_bidder_id = auth.uid() OR a.winner_id = auth.uid())
    )
  );

CREATE INDEX IF NOT EXISTS idx_auction_events_auction ON public.auction_events(auction_id, created_at DESC);

-- ---------- auction_notifications ----------
CREATE TABLE IF NOT EXISTS public.auction_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auction_id uuid NOT NULL REFERENCES public.auctions(id) ON DELETE CASCADE,
  listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.auction_notifications TO authenticated;
GRANT ALL ON public.auction_notifications TO service_role;
ALTER TABLE public.auction_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users see own notifications" ON public.auction_notifications;
CREATE POLICY "Users see own notifications"
  ON public.auction_notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));

DROP POLICY IF EXISTS "Users mark own notifications read" ON public.auction_notifications;
CREATE POLICY "Users mark own notifications read"
  ON public.auction_notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_auction_notifications_user
  ON public.auction_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auction_notifications_unread
  ON public.auction_notifications(user_id) WHERE read_at IS NULL;

-- ---------- bidder_bans ----------
CREATE TABLE IF NOT EXISTS public.bidder_bans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auction_id uuid REFERENCES public.auctions(id) ON DELETE CASCADE,
  reason text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.bidder_bans TO authenticated;
GRANT ALL ON public.bidder_bans TO service_role;
ALTER TABLE public.bidder_bans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Bans visible to admins and self" ON public.bidder_bans;
CREATE POLICY "Bans visible to admins and self"
  ON public.bidder_bans FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));

CREATE INDEX IF NOT EXISTS idx_bidder_bans_lookup ON public.bidder_bans(user_id, auction_id);

-- ---------- helper: notify ----------
CREATE OR REPLACE FUNCTION public._auction_notify(
  p_user uuid, p_auction uuid, p_listing uuid, p_kind text,
  p_title text, p_body text, p_meta jsonb
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.auction_notifications(user_id, auction_id, listing_id, kind, title, body, metadata)
  VALUES (p_user, p_auction, p_listing, p_kind, p_title, p_body, COALESCE(p_meta,'{}'::jsonb));
$$;

-- =========================================================
-- place_bid: atomic bid placement with proxy + anti-snipe
-- =========================================================
CREATE OR REPLACE FUNCTION public.place_bid(
  p_auction_id uuid,
  p_amount numeric,
  p_max_amount numeric DEFAULT NULL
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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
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

  -- ban check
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

  -- minimum next bid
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

  -- Proxy logic: find the highest opposing max bid
  SELECT MAX(b.max_amount), (ARRAY_AGG(b.bidder_id ORDER BY b.max_amount DESC, b.created_at ASC))[1]
    INTO v_other_max, v_other_bidder
  FROM public.bids b
  WHERE b.auction_id = p_auction_id
    AND b.bidder_id <> v_uid
    AND b.max_amount IS NOT NULL;

  -- Determine outcome
  IF v_other_max IS NOT NULL AND v_other_max >= COALESCE(p_max_amount, p_amount) THEN
    -- Opposing proxy wins; current bidder becomes them at min-increment above our max/amount
    v_new_current := LEAST(v_other_max, COALESCE(p_max_amount, p_amount) + v_auction.min_increment);
    v_new_bidder := v_other_bidder;
    -- Record our attempted bid
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_uid, p_amount, p_max_amount, false);
    -- Record auto counter-bid from opposing proxy
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_other_bidder, v_new_current, v_other_max, true);
  ELSE
    -- We win the top spot
    IF v_other_max IS NOT NULL THEN
      v_new_current := LEAST(COALESCE(p_max_amount, p_amount), v_other_max + v_auction.min_increment);
    ELSE
      v_new_current := p_amount;
    END IF;
    v_new_bidder := v_uid;
    INSERT INTO public.bids(auction_id, bidder_id, amount, max_amount, is_auto)
      VALUES (p_auction_id, v_uid, v_new_current, p_max_amount, false);
  END IF;

  -- Anti-snipe: extend +5 min if within last 5 min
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

  -- Update auction totals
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

  -- Notify outbid user
  IF v_prev_bidder IS NOT NULL AND v_prev_bidder <> v_new_bidder THEN
    PERFORM public._auction_notify(v_prev_bidder, p_auction_id, v_auction.listing_id,
      'outbid', 'You have been outbid',
      format('Your bid on %s was topped. New price: %s', v_listing.domain, v_new_current),
      jsonb_build_object('amount', v_new_current));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'current_bid', v_new_current,
    'current_bidder_id', v_new_bidder,
    'extended', v_extended,
    'reserve_met', (v_reserve IS NULL OR v_new_current >= v_reserve)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.place_bid(uuid, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_bid(uuid, numeric, numeric) TO authenticated;

-- =========================================================
-- process_auction_lifecycle: cron worker
-- =========================================================
CREATE OR REPLACE FUNCTION public.process_auction_lifecycle()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_started integer := 0;
  v_closed integer := 0;
  v_forfeited integer := 0;
  r record;
  v_reserve numeric;
  v_next_bidder uuid;
  v_next_amount numeric;
BEGIN
  -- 1) Start scheduled auctions whose start time has passed
  WITH upd AS (
    UPDATE public.auctions
       SET state = 'live'
     WHERE state = 'scheduled'
       AND starts_at <= now()
       AND ends_at > now()
       AND ended = false
     RETURNING id, listing_id
  )
  SELECT COUNT(*) INTO v_started FROM upd;

  -- 2) Close auctions whose ends_at has passed and are still open
  FOR r IN
    SELECT a.*, l.seller_id, l.domain, l.reserve_price AS listing_reserve
    FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
    WHERE a.ended = false
      AND a.ends_at <= now()
      AND a.state NOT IN ('canceled','ended_sold','ended_no_reserve','ended_unpaid')
    FOR UPDATE OF a
  LOOP
    v_reserve := COALESCE(r.reserve_price, r.listing_reserve);

    IF r.current_bidder_id IS NULL OR (v_reserve IS NOT NULL AND r.current_bid < v_reserve) THEN
      -- No winner: reserve not met or no bids
      UPDATE public.auctions
         SET ended = true, state = 'ended_no_reserve'
       WHERE id = r.id;
      -- Relist as active for possible re-auction
      UPDATE public.listings SET status = 'active' WHERE id = r.listing_id;
      INSERT INTO public.auction_events(auction_id, event_type, payload)
        VALUES (r.id, 'closed_no_winner', jsonb_build_object('reason','reserve_not_met'));
      PERFORM public._auction_notify(r.seller_id, r.id, r.listing_id, 'sold_no_reserve',
        'Auction ended without a winner',
        format('Your auction for %s ended without meeting reserve.', r.domain), '{}'::jsonb);
    ELSE
      -- Winner selected, 72h payment window
      UPDATE public.auctions
         SET ended = true,
             state = 'ended_sold',
             winner_id = r.current_bidder_id,
             payment_deadline_at = now() + interval '72 hours'
       WHERE id = r.id;
      UPDATE public.listings SET status = 'pending' WHERE id = r.listing_id;
      INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
        VALUES (r.id, 'winner_selected', r.current_bidder_id,
          jsonb_build_object('amount', r.current_bid, 'deadline_hours', 72));
      PERFORM public._auction_notify(r.current_bidder_id, r.id, r.listing_id, 'won',
        'You won an auction!',
        format('You won %s for %s. Please complete payment within 72 hours.', r.domain, r.current_bid),
        jsonb_build_object('amount', r.current_bid));
      PERFORM public._auction_notify(r.seller_id, r.id, r.listing_id, 'sold',
        'Your auction sold',
        format('%s sold for %s. Awaiting buyer payment.', r.domain, r.current_bid),
        jsonb_build_object('amount', r.current_bid));
    END IF;
    v_closed := v_closed + 1;
  END LOOP;

  -- 3) Forfeit unpaid winners past deadline; try second-chance offer to runner-up
  FOR r IN
    SELECT a.*, l.seller_id, l.domain
    FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
    WHERE a.state = 'ended_sold'
      AND a.paid_at IS NULL
      AND a.payment_deadline_at IS NOT NULL
      AND a.payment_deadline_at <= now()
      AND a.second_chance_bidder_id IS NULL
    FOR UPDATE OF a
  LOOP
    -- Find runner-up (highest bidder who is not the current winner)
    SELECT b.bidder_id, MAX(b.amount)
      INTO v_next_bidder, v_next_amount
    FROM public.bids b
    WHERE b.auction_id = r.id
      AND b.bidder_id <> r.winner_id
    GROUP BY b.bidder_id
    ORDER BY MAX(b.amount) DESC
    LIMIT 1;

    -- Notify seller of forfeit
    PERFORM public._auction_notify(r.seller_id, r.id, r.listing_id, 'winner_forfeit',
      'Buyer did not pay in time',
      format('The winning bidder for %s did not pay within 72 hours.', r.domain), '{}'::jsonb);
    PERFORM public._auction_notify(r.winner_id, r.id, r.listing_id, 'forfeited',
      'You forfeited your win',
      format('Your winning bid on %s was forfeited due to non-payment.', r.domain), '{}'::jsonb);

    IF v_next_bidder IS NOT NULL THEN
      UPDATE public.auctions
         SET second_chance_bidder_id = v_next_bidder,
             second_chance_offered_at = now(),
             payment_deadline_at = now() + interval '72 hours',
             current_bid = v_next_amount,
             current_bidder_id = v_next_bidder,
             winner_id = v_next_bidder
       WHERE id = r.id;
      INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
        VALUES (r.id, 'second_chance_offered', v_next_bidder,
          jsonb_build_object('amount', v_next_amount));
      PERFORM public._auction_notify(v_next_bidder, r.id, r.listing_id, 'second_chance',
        'Second-chance offer',
        format('The winner of %s did not pay. You may buy it at %s within 72 hours.', r.domain, v_next_amount),
        jsonb_build_object('amount', v_next_amount));
    ELSE
      -- No runner-up: relist
      UPDATE public.auctions SET state = 'ended_unpaid' WHERE id = r.id;
      UPDATE public.listings SET status = 'active' WHERE id = r.listing_id;
      INSERT INTO public.auction_events(auction_id, event_type, payload)
        VALUES (r.id, 'relisted_no_runner_up', '{}'::jsonb);
    END IF;
    v_forfeited := v_forfeited + 1;
  END LOOP;

  -- 4) Forfeit second-chance offers that expire too
  FOR r IN
    SELECT a.*, l.seller_id, l.domain
    FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
    WHERE a.state = 'ended_sold'
      AND a.paid_at IS NULL
      AND a.second_chance_bidder_id IS NOT NULL
      AND a.payment_deadline_at <= now()
    FOR UPDATE OF a
  LOOP
    UPDATE public.auctions SET state = 'ended_unpaid' WHERE id = r.id;
    UPDATE public.listings SET status = 'active' WHERE id = r.listing_id;
    INSERT INTO public.auction_events(auction_id, event_type, payload)
      VALUES (r.id, 'second_chance_forfeit', '{}'::jsonb);
    PERFORM public._auction_notify(r.seller_id, r.id, r.listing_id, 'relisted',
      'Auction relisted', format('%s was relisted after second-chance forfeit.', r.domain), '{}'::jsonb);
  END LOOP;

  -- 5) Ending-soon reminders (15 min before) for live auctions
  INSERT INTO public.auction_notifications(user_id, auction_id, listing_id, kind, title, body, metadata)
  SELECT a.current_bidder_id, a.id, a.listing_id, 'ending_soon',
         'Auction ending soon',
         format('The auction for %s ends in ~15 minutes.', l.domain),
         jsonb_build_object('ends_at', a.ends_at)
    FROM public.auctions a
    JOIN public.listings l ON l.id = a.listing_id
   WHERE a.state = 'live'
     AND a.current_bidder_id IS NOT NULL
     AND a.ends_at BETWEEN now() AND now() + interval '15 minutes'
     AND NOT EXISTS (
       SELECT 1 FROM public.auction_notifications n
        WHERE n.auction_id = a.id AND n.user_id = a.current_bidder_id AND n.kind = 'ending_soon'
     );

  RETURN jsonb_build_object('started', v_started, 'closed', v_closed, 'forfeited', v_forfeited);
END;
$$;

REVOKE ALL ON FUNCTION public.process_auction_lifecycle() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_auction_lifecycle() TO service_role;

-- =========================================================
-- Admin controls
-- =========================================================
CREATE OR REPLACE FUNCTION public.admin_cancel_auction(p_auction_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT a.*, l.seller_id, l.domain INTO r
    FROM public.auctions a JOIN public.listings l ON l.id = a.listing_id
    WHERE a.id = p_auction_id FOR UPDATE OF a;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Auction not found'; END IF;

  UPDATE public.auctions
     SET state = 'canceled', ended = true, canceled_reason = p_reason, canceled_by = auth.uid()
   WHERE id = p_auction_id;
  UPDATE public.listings SET status = 'archived' WHERE id = r.listing_id;

  INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
    VALUES (p_auction_id, 'admin_cancel', auth.uid(), jsonb_build_object('reason', p_reason));
  PERFORM public._auction_notify(r.seller_id, p_auction_id, r.listing_id, 'canceled',
    'Auction canceled by admin', p_reason, '{}'::jsonb);
  IF r.current_bidder_id IS NOT NULL THEN
    PERFORM public._auction_notify(r.current_bidder_id, p_auction_id, r.listing_id, 'canceled',
      'Auction canceled', p_reason, '{}'::jsonb);
  END IF;
END; $$;

REVOKE ALL ON FUNCTION public.admin_cancel_auction(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_cancel_auction(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_extend_auction(p_auction_id uuid, p_minutes integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_minutes IS NULL OR p_minutes <= 0 OR p_minutes > 60*24*7 THEN
    RAISE EXCEPTION 'Invalid extension minutes';
  END IF;
  UPDATE public.auctions
     SET ends_at = ends_at + make_interval(mins => p_minutes),
         extend_count = extend_count + 1,
         last_extended_at = now()
   WHERE id = p_auction_id;
  INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
    VALUES (p_auction_id, 'admin_extend', auth.uid(), jsonb_build_object('minutes', p_minutes));
END; $$;

REVOKE ALL ON FUNCTION public.admin_extend_auction(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_extend_auction(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_ban_bidder(p_user_id uuid, p_auction_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
  INSERT INTO public.bidder_bans(user_id, auction_id, reason, created_by)
    VALUES (p_user_id, p_auction_id, p_reason, auth.uid());
END; $$;

REVOKE ALL ON FUNCTION public.admin_ban_bidder(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_ban_bidder(uuid, uuid, text) TO authenticated;

-- =========================================================
-- mark_auction_paid: called by Stripe webhook after checkout
-- =========================================================
CREATE OR REPLACE FUNCTION public.mark_auction_paid(p_auction_id uuid, p_order_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  SELECT a.*, l.seller_id, l.domain INTO r
    FROM public.auctions a JOIN public.listings l ON l.id = a.listing_id
    WHERE a.id = p_auction_id FOR UPDATE OF a;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Auction not found'; END IF;

  UPDATE public.auctions SET paid_at = now() WHERE id = p_auction_id;
  UPDATE public.listings SET status = 'sold' WHERE id = r.listing_id;

  INSERT INTO public.auction_events(auction_id, event_type, actor_id, payload)
    VALUES (p_auction_id, 'paid', r.winner_id, jsonb_build_object('order_id', p_order_id));
  PERFORM public._auction_notify(r.seller_id, p_auction_id, r.listing_id, 'buyer_paid',
    'Buyer paid', format('Payment received for %s.', r.domain), '{}'::jsonb);
END; $$;

REVOKE ALL ON FUNCTION public.mark_auction_paid(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_auction_paid(uuid, uuid) TO service_role;

-- =========================================================
-- Cron: run lifecycle every minute
-- =========================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auction-lifecycle') THEN
    PERFORM cron.unschedule('auction-lifecycle');
  END IF;
  PERFORM cron.schedule(
    'auction-lifecycle',
    '* * * * *',
    $c$ SELECT public.process_auction_lifecycle(); $c$
  );
END $$;
