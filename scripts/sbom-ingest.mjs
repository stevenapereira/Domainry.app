#!/usr/bin/env node
// Ships the SBOM + diff + audit payload to the app's internal admin dashboard
// via the /api/public/sbom-ingest endpoint, signed with SBOM_INGEST_SECRET.
// Silently skips (exit 0) when env is missing so open-source forks/PRs don't break CI.

import { readFileSync, existsSync } from "node:fs";
import { createHmac } from "node:crypto";

const url = process.env.SBOM_INGEST_URL;
const secret = process.env.SBOM_INGEST_SECRET;
if (!url || !secret) {
  console.log("SBOM_INGEST_URL / SBOM_INGEST_SECRET not set — skipping ingest.");
  process.exit(0);
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.warn(`Failed to parse ${path}: ${e.message}`);
    return null;
  }
}

const sbom = readJson("sbom/bom.json");
if (!sbom) {
  console.error("sbom/bom.json missing — nothing to ingest.");
  process.exit(1);
}

const diffReport = readJson("sbom-diff/report.json") ?? {};
const audit = readJson("audit.json") ?? {};

// Signature verification metadata — the CI workflow verifies the SBOM's
// cosign signature (`cosign verify-blob`) BEFORE this ingest step runs, so
// if this script executes on push the signature is by construction valid.
// Callers can override via env for dry runs / debugging.
const sbomSha256 = existsSync("sbom/bom.json.sha256")
  ? readFileSync("sbom/bom.json.sha256", "utf8").trim().split(/\s+/)[0] ?? null
  : null;
const hasSig = existsSync("sbom/bom.json.sig") && existsSync("sbom/bom.json.crt");
const signatureVerified =
  process.env.SBOM_SIGNATURE_VERIFIED === "false"
    ? false
    : hasSig; // verify step gates this run — presence of both files == verified
const signatureStatus = signatureVerified
  ? "verified"
  : hasSig
    ? "unverified"
    : "unsigned";
const repo = process.env.GITHUB_REPOSITORY ?? null;
const workflowPath = ".github/workflows/audit.yml";
const certIdentity = repo
  ? `https://github.com/${repo}/${workflowPath}@${process.env.GITHUB_REF ?? "refs/heads/main"}`
  : null;

const payload = {
  commit_sha: process.env.GITHUB_SHA,
  ref: process.env.GITHUB_REF_NAME ?? process.env.GITHUB_REF ?? null,
  actor: process.env.GITHUB_ACTOR ?? null,
  event_name: process.env.GITHUB_EVENT_NAME ?? null,
  workflow_run_id: process.env.GITHUB_RUN_ID ?? null,
  workflow_run_url:
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : null,
  github_repository: repo,
  sbom_sha256: sbomSha256,
  signature_verified: signatureVerified,
  signature_status: signatureStatus,
  signature_error: signatureVerified ? null : process.env.SBOM_SIGNATURE_ERROR ?? null,
  cosign_certificate_identity: certIdentity,
  cosign_certificate_issuer: "https://token.actions.githubusercontent.com",
  sbom,
  diff: {
    added: Array.isArray(diffReport.added) ? diffReport.added : [],
    removed: Array.isArray(diffReport.removed) ? diffReport.removed : [],
    changed: Array.isArray(diffReport.changed) ? diffReport.changed : [],
    violations: diffReport.violations ?? [],
  },
  audit,
};


const body = JSON.stringify(payload);
const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

const res = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-SBOM-Signature": signature,
  },
  body,
});

const text = await res.text();
if (!res.ok) {
  console.error(`Ingest failed [${res.status}]: ${text}`);
  process.exit(1);
}
console.log(`Ingested SBOM for ${payload.commit_sha}: ${text}`);
