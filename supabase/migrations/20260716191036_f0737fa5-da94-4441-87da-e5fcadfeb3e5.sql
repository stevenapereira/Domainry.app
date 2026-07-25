ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS is_premium boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS premium_price_usd integer;

UPDATE public.listings
SET is_premium = true,
    premium_price_usd = 2500 + (floor(random()*10000))::int
WHERE category = 'demo'
  AND (
    ('x' || substr(md5(slug), 1, 8))::bit(32)::int % 3 = 0
  );
