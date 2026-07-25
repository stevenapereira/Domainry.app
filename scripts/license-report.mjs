#!/usr/bin/env node
// License compliance report generator.
// Reads a CycloneDX SBOM (sbom/bom.json) and produces:
//   - license-report/report.json  — structured per-component data
//   - license-report/report.md    — human-readable summary
//   - license-report/disallowed.txt — list of policy violations (empty = pass)
// Exits non-zero when a disallowed license is present (unless ALLOW_FAIL=1).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const SBOM_PATH = process.env.SBOM_PATH || "sbom/bom.json";
const OUT_DIR = process.env.OUT_DIR || "license-report";

// Policy — edit to tighten/loosen. Strong copyleft is disallowed by default
// because it can subject the whole codebase to the same license terms.
const DISALLOWED = new Set([
  "GPL-1.0", "GPL-1.0-only", "GPL-1.0-or-later",
  "GPL-2.0", "GPL-2.0-only", "GPL-2.0-or-later",
  "GPL-3.0", "GPL-3.0-only", "GPL-3.0-or-later",
  "AGPL-1.0", "AGPL-1.0-only", "AGPL-1.0-or-later",
  "AGPL-3.0", "AGPL-3.0-only", "AGPL-3.0-or-later",
  "SSPL-1.0",
  "BUSL-1.1",
  "CC-BY-NC-1.0", "CC-BY-NC-2.0", "CC-BY-NC-2.5", "CC-BY-NC-3.0", "CC-BY-NC-4.0",
]);
// Weak copyleft — flagged as warnings (report only, do not fail).
const REVIEW = new Set([
  "LGPL-2.0", "LGPL-2.0-only", "LGPL-2.0-or-later",
  "LGPL-2.1", "LGPL-2.1-only", "LGPL-2.1-or-later",
  "LGPL-3.0", "LGPL-3.0-only", "LGPL-3.0-or-later",
  "MPL-1.0", "MPL-1.1", "MPL-2.0",
  "EPL-1.0", "EPL-2.0",
  "CDDL-1.0", "CDDL-1.1",
]);

function extractLicenses(component) {
  const out = [];
  const licenses = component.licenses || [];
  for (const entry of licenses) {
    if (entry.expression) out.push(entry.expression);
    else if (entry.license?.id) out.push(entry.license.id);
    else if (entry.license?.name) out.push(entry.license.name);
  }
  return out.length ? out : ["UNKNOWN"];
}

function classify(license) {
  // Split simple SPDX expressions on OR / AND so we catch dual-licensed packages.
  const parts = license.split(/\s+(?:OR|AND)\s+|\s*\/\s*/i).map((s) => s.replace(/[()]/g, "").trim());
  let worst = "allowed";
  for (const p of parts) {
    if (DISALLOWED.has(p)) return "disallowed";
    if (REVIEW.has(p)) worst = "review";
    else if (p === "UNKNOWN" && worst === "allowed") worst = "unknown";
  }
  return worst;
}

const sbom = JSON.parse(readFileSync(resolve(SBOM_PATH), "utf8"));
const components = sbom.components || [];

const buckets = { disallowed: [], review: [], unknown: [], allowed: [] };
const rows = [];
for (const c of components) {
  const licenses = extractLicenses(c);
  const expression = licenses.join(" OR ");
  const status = classify(expression);
  const row = {
    name: c.name,
    version: c.version || "",
    purl: c.purl || "",
    licenses,
    status,
  };
  rows.push(row);
  buckets[status].push(row);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  resolve(OUT_DIR, "report.json"),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      sbom: SBOM_PATH,
      totals: {
        components: rows.length,
        disallowed: buckets.disallowed.length,
        review: buckets.review.length,
        unknown: buckets.unknown.length,
        allowed: buckets.allowed.length,
      },
      policy: { disallowed: [...DISALLOWED], review: [...REVIEW] },
      components: rows,
    },
    null,
    2,
  ),
);

const md = [];
md.push(`# License Compliance Report`);
md.push(``);
md.push(`Generated: ${new Date().toISOString()}`);
md.push(``);
md.push(`| Status | Count |`);
md.push(`| --- | ---: |`);
md.push(`| ❌ Disallowed | ${buckets.disallowed.length} |`);
md.push(`| ⚠️ Review (weak copyleft) | ${buckets.review.length} |`);
md.push(`| ❓ Unknown | ${buckets.unknown.length} |`);
md.push(`| ✅ Allowed | ${buckets.allowed.length} |`);
md.push(`| **Total** | **${rows.length}** |`);
md.push(``);

for (const [label, key] of [
  ["Disallowed", "disallowed"],
  ["Review", "review"],
  ["Unknown", "unknown"],
]) {
  if (!buckets[key].length) continue;
  md.push(`## ${label}`);
  md.push(``);
  md.push(`| Package | Version | License |`);
  md.push(`| --- | --- | --- |`);
  for (const r of buckets[key]) {
    md.push(`| \`${r.name}\` | ${r.version} | ${r.licenses.join(", ")} |`);
  }
  md.push(``);
}

writeFileSync(resolve(OUT_DIR, "report.md"), md.join("\n"));
writeFileSync(
  resolve(OUT_DIR, "disallowed.txt"),
  buckets.disallowed.map((r) => `${r.name}@${r.version} :: ${r.licenses.join(", ")}`).join("\n"),
);

console.log(
  `License scan: ${rows.length} components — ${buckets.disallowed.length} disallowed, ${buckets.review.length} review, ${buckets.unknown.length} unknown.`,
);

if (buckets.disallowed.length > 0 && process.env.ALLOW_FAIL !== "1") {
  console.error(`\n❌ Disallowed licenses detected:`);
  for (const r of buckets.disallowed) {
    console.error(`  - ${r.name}@${r.version} :: ${r.licenses.join(", ")}`);
  }
  process.exit(1);
}
