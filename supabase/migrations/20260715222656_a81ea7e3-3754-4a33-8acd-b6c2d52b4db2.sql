CREATE TABLE public.issue_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  route text NOT NULL,
  correlation_id text,
  message text NOT NULL,
  contact_email text,
  error_message text,
  user_agent text,
  url text,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open'
);
CREATE INDEX issue_reports_created_at_idx ON public.issue_reports (created_at DESC);
CREATE INDEX issue_reports_correlation_id_idx ON public.issue_reports (correlation_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.issue_reports TO authenticated;
GRANT INSERT ON public.issue_reports TO anon;
GRANT ALL ON public.issue_reports TO service_role;
ALTER TABLE public.issue_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can submit issue reports" ON public.issue_reports FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "Admins can read issue reports" ON public.issue_reports FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update issue reports" ON public.issue_reports FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'));