# Verify a signed SBOM artifact (offline)

Every CI run publishes a `sbom-cyclonedx-<commit>` artifact containing:

| File              | Purpose                                       |
| ----------------- | --------------------------------------------- |
| `bom.json`        | CycloneDX SBOM                                |
| `bom.json.sha256` | SHA-256 checksum (sha256sum -c format)        |
| `bom.json.sig`    | Cosign detached signature (base64)            |
| `bom.json.crt`    | Fulcio short-lived signing certificate (PEM)  |

The signature is keyless (Sigstore) and bound to this repo's
`.github/workflows/audit.yml` workflow via GitHub OIDC.

## Prerequisites

- [`cosign`](https://docs.sigstore.dev/cosign/system_config/installation/)
- `sha256sum` (coreutils; on macOS: `brew install coreutils` → `gsha256sum`,
  or use `shasum -a 256 -c`)
- Optional: [`gh`](https://cli.github.com/) to download the artifact

## 1. Download the artifact

```bash
gh run download --name sbom-cyclonedx-<commit-sha> --dir sbom-<commit-sha>
cd sbom-<commit-sha>
```

Or grab it from the Actions run page in the browser and unzip locally.

## 2. Verify

Use the helper script:

```bash
./scripts/verify-sbom.sh sbom-<commit-sha>
```

Or run the two checks manually — no network needed for the checksum, and
cosign only contacts Sigstore's Rekor transparency log:

```bash
cd sbom-<commit-sha>

# Checksum
sha256sum -c bom.json.sha256

# Keyless signature (adjust identity regex if verifying a fork)
cosign verify-blob \
  --certificate bom.json.crt \
  --signature bom.json.sig \
  --certificate-identity-regexp '^https://github\.com/.+/\.github/workflows/audit\.yml@.*$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  bom.json
```

Both commands must exit `0`. A checksum mismatch means the SBOM was
modified; a signature failure means it wasn't produced by this repo's
audit workflow.

## 3. Fully offline verification

`cosign verify-blob` normally checks the Rekor transparency log over the
network. To verify with **no network**, export the Rekor entry alongside
the artifact at signing time (or once, from a trusted machine) and pass
`--insecure-ignore-tlog=true --rekor-url=""` plus `--bundle` — see the
[cosign offline verification docs](https://docs.sigstore.dev/cosign/verifying/verify/#verify-a-signature-was-added-to-the-transparency-log).
For most audits the default (online Rekor lookup, offline artifact) is
what you want.
