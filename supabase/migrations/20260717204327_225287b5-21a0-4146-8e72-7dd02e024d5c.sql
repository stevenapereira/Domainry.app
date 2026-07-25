ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_category_check;
ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_category_check
  CHECK (category = ANY (ARRAY['payment'::text, 'security'::text, 'content'::text, 'admin'::text]));