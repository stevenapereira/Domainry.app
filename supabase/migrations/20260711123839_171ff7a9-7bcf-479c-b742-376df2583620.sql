-- Rate limiting counters (per identifier + action window)
CREATE TABLE public.rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,        -- ip:hash, user_id, or ip+user_id
  action text NOT NULL,            -- 'auth_signup','auth_signin','offer_create','message_send','checkout_start','contact_form','news_fetch'
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identifier, action, window_start)
);
CREATE INDEX idx_rate_limits_lookup ON public.rate_limits (identifier, action, window_start DESC);
GRANT ALL ON public.rate_limits TO service_role;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service role only" ON public.rate_limits FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Atomic increment + check function
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_identifier text,
  p_action text,
  p_max_count integer,
  p_window_seconds integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window_start timestamptz;
  v_count integer;
BEGIN
  v_window_start := date_trunc('second', now()) - (extract(epoch from now())::bigint % p_window_seconds) * interval '1 second';
  INSERT INTO public.rate_limits (identifier, action, window_start, count)
  VALUES (p_identifier, p_action, v_window_start, 1)
  ON CONFLICT (identifier, action, window_start)
  DO UPDATE SET count = public.rate_limits.count + 1
  RETURNING count INTO v_count;
  -- housekeeping: purge old rows opportunistically
  DELETE FROM public.rate_limits WHERE window_start < now() - interval '1 day';
  RETURN v_count <= p_max_count;
END;
$$;

-- Content spam flags
CREATE TABLE public.content_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type text NOT NULL,      -- 'message','offer','listing','profile'
  content_id uuid NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  reasons text[] NOT NULL DEFAULT '{}',  -- 'links','profanity','repeat','velocity','keyword'
  score integer NOT NULL DEFAULT 0,
  snippet text,
  status text NOT NULL DEFAULT 'pending', -- 'pending','approved','removed'
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_content_flags_status ON public.content_flags (status, created_at DESC);
CREATE INDEX idx_content_flags_content ON public.content_flags (content_type, content_id);
GRANT SELECT, UPDATE ON public.content_flags TO authenticated;
GRANT ALL ON public.content_flags TO service_role;
ALTER TABLE public.content_flags ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins view all flags" ON public.content_flags FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admins update flags" ON public.content_flags FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Blocklist for banned words/phrases (admin-managed)
CREATE TABLE public.spam_keywords (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword text NOT NULL UNIQUE,
  weight integer NOT NULL DEFAULT 5,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.spam_keywords TO authenticated;
GRANT ALL ON public.spam_keywords TO service_role;
ALTER TABLE public.spam_keywords ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated read keywords" ON public.spam_keywords FOR SELECT TO authenticated USING (true);
CREATE POLICY "admins manage keywords" ON public.spam_keywords FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Seed some starter spam keywords (crypto/adult/generic scam terms)
INSERT INTO public.spam_keywords (keyword, weight) VALUES
  ('viagra', 10),('casino', 8),('crypto giveaway', 10),('free bitcoin', 10),
  ('nude', 8),('porn', 8),('sex chat', 8),('escort', 6),
  ('click here to claim', 9),('wire transfer', 6),('western union', 7),
  ('t.me/', 5),('whatsapp +', 5),('telegram @', 4)
ON CONFLICT DO NOTHING;