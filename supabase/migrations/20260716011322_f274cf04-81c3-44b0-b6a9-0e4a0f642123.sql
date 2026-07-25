
-- Snapshot of the last observed state per user-favorited listing.
CREATE TABLE public.favorite_snapshots (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  last_buy_price numeric,
  last_monthly_price numeric,
  last_available boolean,
  last_status text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, listing_id)
);
GRANT SELECT ON public.favorite_snapshots TO authenticated;
GRANT ALL ON public.favorite_snapshots TO service_role;
ALTER TABLE public.favorite_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own snapshots" ON public.favorite_snapshots
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TRIGGER trg_favorite_snapshots_updated_at
  BEFORE UPDATE ON public.favorite_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Alert feed. One row per detected change on a watched listing.
CREATE TYPE public.watch_alert_kind AS ENUM (
  'became_available',
  'became_unavailable',
  'buy_price_dropped',
  'buy_price_increased',
  'rent_price_dropped',
  'rent_price_increased',
  'status_changed'
);

CREATE TABLE public.watch_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  kind public.watch_alert_kind NOT NULL,
  old_value jsonb,
  new_value jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX watch_alerts_user_created_idx ON public.watch_alerts (user_id, created_at DESC);
CREATE INDEX watch_alerts_user_unread_idx ON public.watch_alerts (user_id) WHERE read_at IS NULL;

GRANT SELECT, UPDATE ON public.watch_alerts TO authenticated;
GRANT ALL ON public.watch_alerts TO service_role;
ALTER TABLE public.watch_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own alerts" ON public.watch_alerts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users mark own alerts read" ON public.watch_alerts
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
