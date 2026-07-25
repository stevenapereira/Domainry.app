CREATE TABLE public.user_viewdns_keys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  api_key_ciphertext text NOT NULL,
  label text,
  last_used_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER user_viewdns_keys_updated_at
  BEFORE UPDATE ON public.user_viewdns_keys
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
GRANT ALL ON public.user_viewdns_keys TO service_role;
ALTER TABLE public.user_viewdns_keys ENABLE ROW LEVEL SECURITY;