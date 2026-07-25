
CREATE TABLE public.bid_failure_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL,
  auction_id uuid,
  actor_id uuid,
  bid_cid text,
  request_cid text,
  decision text NOT NULL,
  rule text NOT NULL,
  rule_detail text,
  kind text,
  code text,
  status integer,
  raw_message text
);

CREATE INDEX bid_failure_log_created_at_idx ON public.bid_failure_log (created_at DESC);
CREATE INDEX bid_failure_log_auction_id_idx ON public.bid_failure_log (auction_id);
CREATE INDEX bid_failure_log_actor_id_idx ON public.bid_failure_log (actor_id);
CREATE INDEX bid_failure_log_decision_idx ON public.bid_failure_log (decision);

GRANT SELECT ON public.bid_failure_log TO authenticated;
GRANT ALL ON public.bid_failure_log TO service_role;

ALTER TABLE public.bid_failure_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins and auditors can read bid failures"
  ON public.bid_failure_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor'));
