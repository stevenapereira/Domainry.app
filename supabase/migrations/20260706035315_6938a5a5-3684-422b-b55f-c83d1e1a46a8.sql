
DO $$ BEGIN
  CREATE TYPE public.registrar AS ENUM ('namecheap','godaddy','dynadot','porkbun');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.dropped_domains
  ADD COLUMN IF NOT EXISTS registrar public.registrar NOT NULL DEFAULT 'namecheap',
  ADD COLUMN IF NOT EXISTS affiliate_override_url text;
