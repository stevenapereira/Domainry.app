INSERT INTO public.feature_flags (key, enabled, label, description)
VALUES ('pricing_coverflow_carousel', false, 'Pricing: circular coverflow carousel', 'When on, the pricing page uses a 3D circular carousel that rotates tiers from front to back instead of the sliding carousel.')
ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description;