#!/usr/bin/env bash
# Verify a signed SBOM artifact offline using its .sig/.crt/.sha256 sidecars.
#
# Usage:
#   scripts/verify-sbom.sh <artifact-dir>
#   scripts/verify-sbom.sh <artifact-dir> <expected-identity-regex> <oidc-issuer>
#
# The artifact directory must contain:
#   bom.json          (CycloneDX SBOM)
#   bom.json.sha256   (sha256sum -c compatible line)
#   bom.json.sig      (cosign detached signature, base64)
#   bom.json.crt      (Fulcio short-lived cert, PEM)
#
# Defaults match this project's audit workflow.

set -euo pipefail

DIR="${1:-.}"
IDENTITY_REGEX="${2:-^https://github\\.com/.+/\\.github/workflows/audit\\.yml@.*$}"
OIDC_ISSUER="${3:-https://token.actions.githubusercontent.com}"

cd "$DIR"

for f in bom.json bom.json.sha256 bom.json.sig bom.json.crt; do
  [[ -f "$f" ]] || { echo "missing: $f" >&2; exit 1; }
done

command -v cosign >/dev/null || { echo "cosign not installed: https://docs.sigstore.dev/cosign/system_config/installation/" >&2; exit 2; }
command -v sha256sum >/dev/null || { echo "sha256sum not installed" >&2; exit 2; }

echo "==> Checksum"
sha256sum -c bom.json.sha256

echo "==> Cosign keyless signature"
cosign verify-blob \
  --certificate bom.json.crt \
  --signature bom.json.sig \
  --certificate-identity-regexp "$IDENTITY_REGEX" \
  --certificate-oidc-issuer "$OIDC_ISSUER" \
  bom.json

echo
echo "OK — SBOM checksum and Sigstore signature verified."
