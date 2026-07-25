
CREATE TABLE public.domain_watches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  notify_available boolean NOT NULL DEFAULT true,
  max_buy_price numeric,
  max_monthly_price numeric,
  active boolean NOT NULL DEFAULT true,
  last_available boolean,
  last_buy_price numeric,
  last_monthly_price numeric,
  last_alerted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, listing_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.domain_watches TO authenticated;
GRANT ALL ON public.domain_watches TO service_role;

ALTER TABLE public.domain_watches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own watches" ON public.domain_watches
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users insert own watches" ON public.domain_watches
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own watches" ON public.domain_watches
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own watches" ON public.domain_watches
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE TRIGGER trg_domain_watches_updated_at
  BEFORE UPDATE ON public.domain_watches
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE INDEX domain_watches_user_idx ON public.domain_watches (user_id, created_at DESC);
CREATE INDEX domain_watches_active_idx ON public.domain_watches (active) WHERE active = true;
