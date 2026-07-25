
CREATE TABLE public.banner_paid_slot_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid,
  domain text NOT NULL,
  action text NOT NULL CHECK (action IN ('extend','shorten','delete')),
  actor_id uuid,
  days_changed integer,
  previous_ends_at timestamptz,
  new_ends_at timestamptz,
  starts_at timestamptz,
  label_price numeric,
  currency text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX banner_paid_slot_audit_slot_idx
  ON public.banner_paid_slot_audit(slot_id, created_at DESC);
CREATE INDEX banner_paid_slot_audit_created_idx
  ON public.banner_paid_slot_audit(created_at DESC);

GRANT SELECT, INSERT ON public.banner_paid_slot_audit TO authenticated;
GRANT ALL ON public.banner_paid_slot_audit TO service_role;

ALTER TABLE public.banner_paid_slot_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read paid slot audit"
  ON public.banner_paid_slot_audit
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert paid slot audit"
  ON public.banner_paid_slot_audit
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
