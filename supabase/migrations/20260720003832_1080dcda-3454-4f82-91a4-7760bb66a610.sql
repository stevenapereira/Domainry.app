
CREATE OR REPLACE FUNCTION public.normalize_dropped_domain()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.domain IS NULL OR length(trim(NEW.domain)) = 0 THEN
    RAISE EXCEPTION 'domain cannot be empty';
  END IF;
  NEW.domain := lower(trim(NEW.domain));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_dropped_domain ON public.dropped_domains;
CREATE TRIGGER trg_normalize_dropped_domain
  BEFORE INSERT OR UPDATE OF domain ON public.dropped_domains
  FOR EACH ROW EXECUTE FUNCTION public.normalize_dropped_domain();

ALTER TABLE public.dropped_domains
  DROP CONSTRAINT IF EXISTS dropped_domains_domain_normalized_chk;
ALTER TABLE public.dropped_domains
  ADD CONSTRAINT dropped_domains_domain_normalized_chk
  CHECK (domain = lower(domain) AND domain = trim(domain) AND length(domain) > 0);

-- UNIQUE(domain) already exists as dropped_domains_domain_key; leave in place.
