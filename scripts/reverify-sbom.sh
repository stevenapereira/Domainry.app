#!/usr/bin/env bash
# Re-verify an SBOM artifact at promotion time.
#
# Runs the SAME checks a downstream consumer would run, against artifacts
# pulled from wherever they're being reused (a different workflow, a release
# job, a manual re-run). Guarantees the bytes on disk still match the
# signature + attestation before we promote them.
#
# Required env:
#   SBOM_DIR                Path to a directory containing bom.json,
#                           bom.json.sha256, bom.json.sig, bom.json.crt
#   IDENTITY_REGEX          cosign --certificate-identity-regexp value
#   OIDC_ISSUER             cosign --certificate-oidc-issuer value
#                           (default: https://token.actions.githubusercontent.com)
#   GH_REPO                 owner/repo for `gh attestation verify`
#   GH_TOKEN                token with attestations:read (for gh)
#
# Exit non-zero on ANY failure so the promotion job is blocked.

set -euo pipefail

: "${SBOM_DIR:?SBOM_DIR is required}"
: "${IDENTITY_REGEX:?IDENTITY_REGEX is required}"
: "${GH_REPO:?GH_REPO is required}"
OIDC_ISSUER="${OIDC_ISSUER:-https://token.actions.githubusercontent.com}"

BOM="$SBOM_DIR/bom.json"
SUM="$SBOM_DIR/bom.json.sha256"
SIG="$SBOM_DIR/bom.json.sig"
CRT="$SBOM_DIR/bom.json.crt"

echo "▶ Re-verify SBOM in $SBOM_DIR"
for f in "$BOM" "$SUM" "$SIG" "$CRT"; do
  if [ ! -s "$f" ]; then
    echo "✗ Missing or empty artifact: $f" >&2
    exit 1
  fi
done

echo "▶ [1/3] Re-checking SHA-256 checksum…"
( cd "$SBOM_DIR" && sha256sum -c "$(basename "$SUM")" )

echo "▶ [2/3] Re-verifying cosign keyless signature…"
cosign verify-blob \
  --certificate "$CRT" \
  --signature "$SIG" \
  --certificate-identity-regexp "$IDENTITY_REGEX" \
  --certificate-oidc-issuer "$OIDC_ISSUER" \
  "$BOM"

echo "▶ [3/3] Re-verifying GitHub build-provenance attestation…"
gh attestation verify "$BOM" \
  --repo "$GH_REPO" \
  --predicate-type https://slsa.dev/provenance/v1

echo "✅ SBOM re-verified — safe to promote."
