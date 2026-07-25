#!/usr/bin/env node
/**
 * Filter `bun audit --json` output through .security/allowlist.json.
 *
 * Behavior:
 *   - Fails (exit 1) if any high/critical advisory is NOT suppressed.
 *   - Fails (exit 1) if a suppression entry is expired (forces review).
 *   - Warns (does not fail) if a suppression entry matches nothing
 *     (stale entry — clean it up).
 *   - Exits 0 when every remaining high/critical is covered by a
 *     non-expired suppression, or when there are none.
 *
 * Allowlist entry shape (see .security/allowlist.json):
 *   {
 *     "advisoryId": "GHSA-xxxx-xxxx-xxxx",  // optional
 *     "package":    "some-pkg",             // optional (pair with cve)
 *     "cve":        "CVE-2025-12345",       // optional
 *     "reason":     "why we accept this",   // required
 *     "expires":    "2026-01-31",           // required, YYYY-MM-DD
 *     "owner":      "security@example.com"  // optional
 *   }
 *
 * An advisory matches when its GHSA id equals advisoryId, OR when its
 * package name equals `package` AND one of its CVE ids equals `cve`.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const AUDIT_JSON = process.argv[2] ?? "audit.json";
const ALLOWLIST = process.argv[3] ?? ".security/allowlist.json";
const FAIL_LEVELS = new Set(["high", "critical"]);

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  const raw = readFileSync(path, "utf8").trim();
  if (!raw) return fallback;
  return JSON.parse(raw);
}

function normalizeAdvisories(audit) {
  // Two shapes are supported: the npm audit v2 shape (advisories keyed by id)
  // and `bun audit --json`, which keys an array of advisories by package name.
  const out = [];
  const ghsaFromUrl = (url) => {
    const m = /\/(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})\b/i.exec(String(url ?? ""));
    return m ? m[1] : null;
  };
  const push = (key, pkg, a) =>
    out.push({
      key,
      ghsa: a.github_advisory_id ?? a.ghsa_id ?? ghsaFromUrl(a.url),
      pkg: a.module_name ?? a.name ?? a.package ?? pkg,
      severity: String(a.severity ?? "").toLowerCase(),
      cves: Array.isArray(a.cves) ? a.cves : [],
      title: a.title ?? "",
      url: a.url ?? "",
    });

  const nested = audit?.advisories ?? audit?.vulnerabilities;
  const root = nested ?? audit ?? {};
  for (const [key, value] of Object.entries(root)) {
    if (Array.isArray(value)) {
      for (const a of value) if (a && typeof a === "object") push(key, key, a);
    } else if (value && typeof value === "object") {
      push(key, key, value);
    }
  }
  return out;
}

function matches(entry, adv) {
  if (entry.advisoryId && adv.ghsa && entry.advisoryId === adv.ghsa) return true;
  if (entry.package && entry.cve && adv.pkg === entry.package && adv.cves.includes(entry.cve)) {
    return true;
  }
  return false;
}

const today = new Date().toISOString().slice(0, 10);

const audit = loadJson(AUDIT_JSON, {});
const allowlist = loadJson(ALLOWLIST, { suppressions: [] });
const suppressions = (allowlist.suppressions ?? []).map((e, i) => ({ ...e, _idx: i }));

let hasError = false;

// Validate suppressions up front — reject any missing required fields.
for (const s of suppressions) {
  if (!s.expires || !/^\d{4}-\d{2}-\d{2}$/.test(s.expires)) {
    console.error(`::error::allowlist entry #${s._idx} missing valid 'expires' (YYYY-MM-DD)`);
    hasError = true;
  }
  if (!s.reason) {
    console.error(`::error::allowlist entry #${s._idx} missing 'reason'`);
    hasError = true;
  }
  if (!s.advisoryId && !(s.package && s.cve)) {
    console.error(`::error::allowlist entry #${s._idx} must set 'advisoryId' or ('package' + 'cve')`);
    hasError = true;
  }
}

const advisories = normalizeAdvisories(audit).filter((a) => FAIL_LEVELS.has(a.severity));
const usedSuppressionIdx = new Set();
const unsuppressed = [];
const suppressed = [];

for (const adv of advisories) {
  const hit = suppressions.find((s) => matches(s, adv));
  if (!hit) {
    unsuppressed.push(adv);
    continue;
  }
  const expired = hit.expires < today;
  if (expired) {
    console.error(
      `::error::Suppression for ${adv.ghsa ?? adv.pkg} EXPIRED on ${hit.expires} — review or remove.`,
    );
    unsuppressed.push({ ...adv, _expired: hit });
    hasError = true;
  } else {
    usedSuppressionIdx.add(hit._idx);
    suppressed.push({ adv, hit });
  }
}

// Warn on stale suppressions (matched nothing).
for (const s of suppressions) {
  if (!usedSuppressionIdx.has(s._idx) && s.expires >= today) {
    console.warn(
      `::warning::Allowlist entry #${s._idx} (${s.advisoryId ?? `${s.package}/${s.cve}`}) matched no advisory — remove if no longer needed.`,
    );
  }
}

if (suppressed.length) {
  console.log(`\nSuppressed (${suppressed.length}):`);
  for (const { adv, hit } of suppressed) {
    console.log(
      `  - ${adv.severity.toUpperCase()} ${adv.ghsa ?? "-"} ${adv.pkg} — expires ${hit.expires} — ${hit.reason}`,
    );
  }
}

if (unsuppressed.length) {
  console.error(`\nUnsuppressed high/critical advisories (${unsuppressed.length}):`);
  for (const adv of unsuppressed) {
    console.error(
      `  - ${adv.severity.toUpperCase()} ${adv.ghsa ?? "-"} ${adv.pkg} :: ${adv.title} ${adv.url}`,
    );
  }
  hasError = true;
}

if (hasError) {
  console.error(
    `\nFAIL: ${unsuppressed.length} advisory(ies) not covered by ${resolve(ALLOWLIST)}.`,
  );
  process.exit(1);
}

console.log(
  `\nOK: 0 unsuppressed high/critical advisories (${suppressed.length} suppressed).`,
);
