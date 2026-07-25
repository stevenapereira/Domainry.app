UPDATE public.dropped_domains
SET registrar = 'dynadot'::public.registrar
WHERE source = 'drop-source:dynadot'
  AND registrar = 'namecheap'::public.registrar;

UPDATE public.dropped_domains
SET registrar = 'godaddy'::public.registrar
WHERE source = 'drop-source:godaddy_auctions'
  AND registrar = 'namecheap'::public.registrar;

UPDATE public.dropped_domains
SET registrar = 'sav'::public.registrar
WHERE source = 'drop-source:sav'
  AND registrar = 'namecheap'::public.registrar;