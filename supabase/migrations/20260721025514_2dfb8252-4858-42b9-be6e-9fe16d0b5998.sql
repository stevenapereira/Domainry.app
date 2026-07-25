
-- User portfolio: bring-your-own domains
CREATE TYPE public.user_domain_source AS ENUM (
  'csv','manual','godaddy','namecheap','dynadot','sav','namecom',
  'oauth_google','oauth_generic','whois_lookup','nameserver_lookup'
);

CREATE TYPE public.user_domain_verification_status AS ENUM (
  'not_required','pending','verified','failed'
);

CREATE TYPE public.user_domain_verification_method AS ENUM (
  'registrar_connection','dns_txt','whois_email'
);

CREATE TYPE public.registrar_provider AS ENUM (
  'godaddy','namecheap','dynadot','sav','namecom'
);

CREATE TABLE public.user_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  domain text NOT NULL,
  source public.user_domain_source NOT NULL DEFAULT 'manual',
  source_ref text,
  verification_status public.user_domain_verification_status NOT NULL DEFAULT 'pending',
  verification_method public.user_domain_verification_method,
  verification_token text,
  verified_at timestamptz,
  whois_registrant_email text,
  nameservers text[],
  expiry_date date,
  registrar text,
  notes text,
  suggested_price numeric,
  suggested_currency text DEFAULT 'USD',
  suggested_min_offer numeric,
  suggested_category text,
  suggested_tags text[],
  suggested_description text,
  default_action text NOT NULL DEFAULT 'portfolio',
  linked_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, domain)
);

CREATE INDEX user_domains_user_idx ON public.user_domains(user_id);
CREATE INDEX user_domains_verification_idx ON public.user_domains(user_id, verification_status);

CREATE OR REPLACE FUNCTION public.normalize_user_domain()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.domain IS NULL OR length(trim(NEW.domain)) = 0 THEN
    RAISE EXCEPTION 'domain cannot be empty';
  END IF;
  NEW.domain := lower(trim(NEW.domain));
  IF NEW.verification_token IS NULL AND NEW.verification_status = 'pending' THEN
    NEW.verification_token := encode(gen_random_bytes(16), 'hex');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_domains_normalize
  BEFORE INSERT OR UPDATE ON public.user_domains
  FOR EACH ROW EXECUTE FUNCTION public.normalize_user_domain();

CREATE TRIGGER user_domains_updated_at
  BEFORE UPDATE ON public.user_domains
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_domains TO authenticated;
GRANT ALL ON public.user_domains TO service_role;
ALTER TABLE public.user_domains ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage their own domains"
  ON public.user_domains FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Admins can view all user domains"
  ON public.user_domains FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(),'admin'));

-- Registrar API-key connections (encrypted server-side)
CREATE TABLE public.user_registrar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  registrar public.registrar_provider NOT NULL,
  label text,
  api_key_ciphertext text NOT NULL,
  api_secret_ciphertext text,
  account_ref text,
  extra jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active',
  domains_count int NOT NULL DEFAULT 0,
  last_sync_at timestamptz,
  last_sync_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_registrar_connections_user_idx ON public.user_registrar_connections(user_id);

CREATE TRIGGER user_registrar_connections_updated_at
  BEFORE UPDATE ON public.user_registrar_connections
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Server-only table: no authenticated grant (all reads/writes via server fns using service_role)
GRANT ALL ON public.user_registrar_connections TO service_role;
ALTER TABLE public.user_registrar_connections ENABLE ROW LEVEL SECURITY;

-- No policies for authenticated; only service_role client can read.

-- Import batch audit / progress
CREATE TABLE public.user_domain_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source public.user_domain_source NOT NULL,
  mode text NOT NULL DEFAULT 'import',
  connection_id uuid REFERENCES public.user_registrar_connections(id) ON DELETE SET NULL,
  total_rows int NOT NULL DEFAULT 0,
  new_count int NOT NULL DEFAULT 0,
  duplicate_count int NOT NULL DEFAULT 0,
  failed_count int NOT NULL DEFAULT 0,
  error_sample jsonb NOT NULL DEFAULT '[]'::jsonb,
  stage text NOT NULL DEFAULT 'queued',
  stage_detail text,
  progress_current int NOT NULL DEFAULT 0,
  progress_total int NOT NULL DEFAULT 0,
  stage_updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_domain_import_batches_user_idx ON public.user_domain_import_batches(user_id, created_at DESC);

GRANT SELECT ON public.user_domain_import_batches TO authenticated;
GRANT ALL ON public.user_domain_import_batches TO service_role;
ALTER TABLE public.user_domain_import_batches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read their own import batches"
  ON public.user_domain_import_batches FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- App User Connections storage (encrypted) — used by future OAuth connectors
CREATE TABLE IF NOT EXISTS public.app_user_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  connector_id text NOT NULL,
  connection_key_ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, connector_id)
);
GRANT ALL ON public.app_user_connections TO service_role;
ALTER TABLE public.app_user_connections ENABLE ROW LEVEL SECURITY;
