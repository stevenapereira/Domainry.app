
ALTER TABLE public.sbom_snapshots
  ADD COLUMN IF NOT EXISTS signature_verified boolean,
  ADD COLUMN IF NOT EXISTS signature_status text,
  ADD COLUMN IF NOT EXISTS signature_error text,
  ADD COLUMN IF NOT EXISTS signature_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS sbom_sha256 text,
  ADD COLUMN IF NOT EXISTS cosign_certificate_identity text,
  ADD COLUMN IF NOT EXISTS cosign_certificate_issuer text,
  ADD COLUMN IF NOT EXISTS github_repository text;
