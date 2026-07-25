insert into public.feature_flags (key, enabled, label, description)
values ('pricing_coverflow_carousel', false, 'Pricing: circular 3D carousel', 'When on, the /pricing membership tiers rotate front-to-back in a 3D circle instead of sliding sideways.')
on conflict (key) do nothing;