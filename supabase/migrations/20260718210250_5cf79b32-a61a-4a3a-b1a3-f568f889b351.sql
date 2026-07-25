CREATE TABLE public.banner_simulator_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.banner_simulator_presets TO authenticated;
GRANT ALL ON public.banner_simulator_presets TO service_role;

ALTER TABLE public.banner_simulator_presets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own simulator presets"
  ON public.banner_simulator_presets FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "Users insert own simulator presets"
  ON public.banner_simulator_presets FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own simulator presets"
  ON public.banner_simulator_presets FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own simulator presets"
  ON public.banner_simulator_presets FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

CREATE TRIGGER banner_simulator_presets_updated_at
  BEFORE UPDATE ON public.banner_simulator_presets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
