CREATE TABLE public.audit_filter_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.audit_filter_presets TO authenticated;
GRANT ALL ON public.audit_filter_presets TO service_role;

ALTER TABLE public.audit_filter_presets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Auditors/admins can view own audit presets"
  ON public.audit_filter_presets FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor')));

CREATE POLICY "Auditors/admins can insert own audit presets"
  ON public.audit_filter_presets FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor')));

CREATE POLICY "Auditors/admins can update own audit presets"
  ON public.audit_filter_presets FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor')))
  WITH CHECK (auth.uid() = user_id AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor')));

CREATE POLICY "Auditors/admins can delete own audit presets"
  ON public.audit_filter_presets FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'auditor')));

CREATE TRIGGER update_audit_filter_presets_updated_at
  BEFORE UPDATE ON public.audit_filter_presets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
