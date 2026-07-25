#!/usr/bin/env node
/**
 * Convert `bun audit --json` output into SARIF 2.1.0 for GitHub code scanning.
 *
 * - Emits one result per high/critical advisory.
 * - Entries covered by a non-expired suppression in .security/allowlist.json
 *   are attached as SARIF `suppressions` (kind: "external", justification:
 *   the allowlist reason) so GitHub shows them as dismissed but still tracks
 *   the trend line.
 * - Expired suppressions are surfaced as active results (matching the
 *   allowlist enforcer's behavior).
 * - Result locations point at package.json for direct dependencies and
 *   bun.lock for transitive ones, at the first line that mentions the
 *   package name so annotations land somewhere reviewable.
 *
 * Usage: node scripts/audit-sarif.mjs [audit.json] [.security/allowlist.json] [out.sarif]
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const AUDIT_JSON = process.argv[2] ?? "audit.json";
const ALLOWLIST = process.argv[3] ?? ".security/allowlist.json";
const OUT = process.argv[4] ?? "audit-sarif/bun-audit.sarif";
const FAIL_LEVELS = new Set(["high", "critical"]);

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  const raw = readFileSync(path, "utf8").trim();
  return raw ? JSON.parse(raw) : fallback;
}

function normalizeAdvisories(audit) {
  const out = [];
  const adv = audit?.advisories ?? audit?.vulnerabilities ?? {};
  for (const [key, a] of Object.entries(adv)) {
    if (!a || typeof a !== "object") continue;
    out.push({
      key,
      ghsa: a.github_advisory_id ?? a.ghsa_id ?? null,
      pkg: a.module_name ?? a.name ?? a.package ?? "",
      severity: String(a.severity ?? "").toLowerCase(),
      cves: Array.isArray(a.cves) ? a.cves : [],
      title: a.title ?? "",
      url: a.url ?? "",
      recommendation: a.recommendation ?? "",
      vulnerable_versions: a.vulnerable_versions ?? "",
      patched_versions: a.patched_versions ?? "",
    });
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

// Find a plausible line for `pkg` in package.json (direct) or bun.lock (transitive).
function locate(pkg) {
  const files = ["package.json", "bun.lock"];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    // Prefer a quoted dependency key match; fall back to any mention.
    const needle = `"${pkg}"`;
    let idx = lines.findIndex((l) => l.includes(needle));
    if (idx < 0) idx = lines.findIndex((l) => l.includes(pkg));
    if (idx >= 0) {
      return { uri: file, startLine: idx + 1 };
    }
  }
  return { uri: "package.json", startLine: 1 };
}

function sarifLevel(sev) {
  if (sev === "critical") return "error";
  if (sev === "high") return "error";
  if (sev === "moderate" || sev === "medium") return "warning";
  return "note";
}

const audit = loadJson(AUDIT_JSON, {});
const allowlist = loadJson(ALLOWLIST, { suppressions: [] });
const today = new Date().toISOString().slice(0, 10);
const suppressions = (allowlist.suppressions ?? []).map((e, i) => ({ ...e, _idx: i }));

const advisories = normalizeAdvisories(audit).filter((a) => FAIL_LEVELS.has(a.severity));

const rulesById = new Map();
const results = [];

for (const adv of advisories) {
  const ruleId = adv.ghsa ?? `bun-audit/${adv.pkg}/${adv.severity}`;
  if (!rulesById.has(ruleId)) {
    rulesById.set(ruleId, {
      id: ruleId,
      name: (adv.title || ruleId).slice(0, 120),
      shortDescription: { text: adv.title || ruleId },
      fullDescription: {
        text:
          [
            adv.title,
            adv.vulnerable_versions && `Vulnerable: ${adv.vulnerable_versions}`,
            adv.patched_versions && `Patched: ${adv.patched_versions}`,
            adv.recommendation,
          ]
            .filter(Boolean)
            .join(" — ") || `Advisory ${ruleId}`,
      },
      helpUri: adv.url || undefined,
      properties: {
        "security-severity": adv.severity === "critical" ? "9.8" : "7.5",
        tags: ["security", "supply-chain", adv.severity],
      },
    });
  }

  const loc = locate(adv.pkg);
  const hit = suppressions.find((s) => matches(s, adv));
  const expired = hit && hit.expires < today;
  const activeSuppression = hit && !expired;

  const result = {
    ruleId,
    level: sarifLevel(adv.severity),
    message: {
      text: `${adv.severity.toUpperCase()} in ${adv.pkg}${adv.cves.length ? ` (${adv.cves.join(", ")})` : ""}: ${adv.title || "See advisory"}${adv.url ? ` — ${adv.url}` : ""}`,
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: loc.uri },
          region: { startLine: loc.startLine },
        },
      },
    ],
    partialFingerprints: {
      advisory: adv.ghsa ?? `${adv.pkg}:${adv.cves.join(",") || adv.severity}`,
      package: adv.pkg,
    },
    properties: { package: adv.pkg, cves: adv.cves, severity: adv.severity },
  };

  if (activeSuppression) {
    result.suppressions = [
      {
        kind: "external",
        status: "accepted",
        justification: `${hit.reason} (expires ${hit.expires}${hit.owner ? `, owner ${hit.owner}` : ""})`,
      },
    ];
  } else if (expired) {
    result.message.text += ` [suppression EXPIRED ${hit.expires} — reinstate or remove]`;
  }

  results.push(result);
}

const sarif = {
  $schema: "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/Schemata/sarif-schema-2.1.0.json",
  version: "2.1.0",
  runs: [
    {
      tool: {
        driver: {
          name: "bun-audit",
          informationUri: "https://bun.sh/docs/cli/audit",
          rules: Array.from(rulesById.values()),
        },
      },
      results,
      properties: {
        allowlist: ALLOWLIST,
        generatedAt: new Date().toISOString(),
        totals: {
          advisories: advisories.length,
          suppressed: results.filter((r) => r.suppressions?.length).length,
          active: results.filter((r) => !r.suppressions?.length).length,
        },
      },
    },
  ],
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(sarif, null, 2));
console.log(
  `Wrote ${OUT} — ${results.length} finding(s), ${sarif.runs[0].properties.totals.suppressed} suppressed.`,
);
