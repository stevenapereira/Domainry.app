
CREATE TABLE public.marketing_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  subtitle text,
  body text NOT NULL DEFAULT '',
  seo_description text,
  published boolean NOT NULL DEFAULT false,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.marketing_pages TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketing_pages TO authenticated;
GRANT ALL ON public.marketing_pages TO service_role;

ALTER TABLE public.marketing_pages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone reads published pages"
  ON public.marketing_pages FOR SELECT
  USING (published = true OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins insert pages"
  ON public.marketing_pages FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update pages"
  ON public.marketing_pages FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete pages"
  ON public.marketing_pages FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER marketing_pages_updated_at
  BEFORE UPDATE ON public.marketing_pages
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.marketing_pages (slug, title, subtitle, body, seo_description, published) VALUES
  ('pricing', 'Free to list. Fair to sell.', 'No monthly fees. Keep 90% of every sale.', '', 'List domains free on Domainry. Keep 90% of every sale with a flat 10% closing fee.', false),
  ('how-it-works', 'How Domainry works', 'Buy, rent, or auction — every deal is escrow-backed.', '', 'Learn how buying, renting, and auctioning domains works on Domainry.', false),
  ('terms', 'Terms of Service', 'Last updated: July 2026', E'## 1. Acceptance\nBy using Domainry you agree to these terms.\n\n## 2. Listings\nSellers warrant they own or control the domains they list.\n\n## 3. Fees\nA 10% closing fee applies to every completed sale.\n\n## 4. Handoff\nSales use manual EPP/DNS handoff assisted by our team.', 'Domainry terms of service.', true),
  ('privacy', 'Privacy Policy', 'Last updated: July 2026', E'## Data we collect\nAccount email, listings, messages, payment metadata.\n\n## How we use it\nTo operate the marketplace, process payments, and prevent fraud.\n\n## Your rights\nContact support to export or delete your account data.', 'Domainry privacy policy.', true);
