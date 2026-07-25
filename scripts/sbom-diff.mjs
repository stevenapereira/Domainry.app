#!/usr/bin/env node
// SBOM diff — compares the current CycloneDX SBOM against a previous one
// and fails the build when NEW components carry high or critical CVEs
// according to `bun audit --json`.
//
// Inputs (env):
//   CURRENT_SBOM   default sbom/bom.json
//   PREVIOUS_SBOM  default sbom-previous/bom.json  (missing = first run, pass)
//   AUDIT_JSON     default audit.json              (missing = skip vuln gate)
//   OUT_DIR        default sbom-diff
//
// Output:
//   sbom-diff/report.md      human summary (added / removed / upgraded)
//   sbom-diff/report.json    machine-readable diff
//   sbom-diff/violations.txt new high/critical packages (empty = pass)
//
// Exits 1 when any newly added or version-changed component matches a
// high/critical advisory in AUDIT_JSON. Set ALLOW_FAIL=1 to report only.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const CURRENT = process.env.CURRENT_SBOM || "sbom/bom.json";
const PREVIOUS = process.env.PREVIOUS_SBOM || "sbom-previous/bom.json";
const AUDIT = process.env.AUDIT_JSON || "audit.json";
const OUT_DIR = process.env.OUT_DIR || "sbom-diff";

function loadSbom(path) {
  if (!existsSync(path)) return null;
  const doc = JSON.parse(readFileSync(resolve(path), "utf8"));
  const map = new Map();
  for (const c of doc.components || []) {
    if (!c.name) continue;
    map.set(c.name, { name: c.name, version: c.version || "", purl: c.purl || "" });
  }
  return map;
}

function loadAdvisories(path) {
  // bun audit --json emits an object keyed by package name → { severity, ... }
  // or an array of advisories depending on version. Normalize to
  // Map<name, Set<severity>>.
  if (!existsSync(path)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch {
    return null;
  }
  const out = new Map();
  const push = (name, sev) => {
    if (!name || !sev) return;
    const s = String(sev).toLowerCase();
    if (!out.has(name)) out.set(name, new Set());
    out.get(name).add(s);
  };
  if (Array.isArray(raw)) {
    for (const a of raw) push(a.module_name || a.package || a.name, a.severity);
  } else if (raw && typeof raw === "object") {
    // { advisories: { id: { module_name, severity } } } or { vulnerabilities: {...} }
    const advisories = raw.advisories || raw.vulnerabilities || raw;
    for (const [key, val] of Object.entries(advisories)) {
      if (val && typeof val === "object") {
        push(val.module_name || val.package || val.name || key, val.severity);
        for (const v of val.via || []) if (typeof v === "object") push(v.name, v.severity);
      }
    }
  }
  return out;
}

const current = loadSbom(CURRENT);
if (!current) {
  console.error(`Current SBOM not found at ${CURRENT}`);
  process.exit(2);
}
const previous = loadSbom(PREVIOUS);
const advisories = loadAdvisories(AUDIT);

mkdirSync(OUT_DIR, { recursive: true });

if (!previous) {
  const msg = `No previous SBOM at ${PREVIOUS} — baseline established, skipping diff.`;
  console.log(msg);
  writeFileSync(resolve(OUT_DIR, "report.md"), `# SBOM Diff\n\n${msg}\n`);
  writeFileSync(
    resolve(OUT_DIR, "report.json"),
    JSON.stringify({ baseline: true, current: current.size }, null, 2),
  );
  writeFileSync(resolve(OUT_DIR, "violations.txt"), "");
  process.exit(0);
}

const added = [];
const removed = [];
const changed = [];
for (const [name, c] of current) {
  const p = previous.get(name);
  if (!p) added.push(c);
  else if (p.version !== c.version) changed.push({ name, from: p.version, to: c.version, purl: c.purl });
}
for (const [name, p] of previous) if (!current.has(name)) removed.push(p);

function severityFor(name) {
  if (!advisories) return null;
  const s = advisories.get(name);
  if (!s) return null;
  if (s.has("critical")) return "critical";
  if (s.has("high")) return "high";
  return null;
}

const violations = [];
for (const c of added) {
  const sev = severityFor(c.name);
  if (sev) violations.push({ ...c, severity: sev, kind: "added" });
}
for (const c of changed) {
  const sev = severityFor(c.name);
  if (sev) violations.push({ ...c, severity: sev, kind: "upgraded" });
}

writeFileSync(
  resolve(OUT_DIR, "report.json"),
  JSON.stringify(
    {
      current: current.size,
      previous: previous.size,
      added,
      removed,
      changed,
      addedCount: added.length,
      removedCount: removed.length,
      changedCount: changed.length,
      violations,
      advisoriesLoaded: advisories?.size ?? 0,
    },
    null,
    2,
  ),
);


const md = [];
md.push(`# SBOM Diff`);
md.push(``);
md.push(`| Metric | Count |`);
md.push(`| --- | ---: |`);
md.push(`| Previous components | ${previous.size} |`);
md.push(`| Current components | ${current.size} |`);
md.push(`| ➕ Added | ${added.length} |`);
md.push(`| 🔄 Version changed | ${changed.length} |`);
md.push(`| ➖ Removed | ${removed.length} |`);
md.push(`| ❌ High/critical violations | ${violations.length} |`);
md.push(``);

if (violations.length) {
  md.push(`## ❌ New high/critical risk packages`);
  md.push(``);
  md.push(`| Package | Version | Change | Severity |`);
  md.push(`| --- | --- | --- | --- |`);
  for (const v of violations) {
    const ver = v.kind === "upgraded" ? `${v.from} → ${v.to}` : v.version;
    md.push(`| \`${v.name}\` | ${ver} | ${v.kind} | **${v.severity}** |`);
  }
  md.push(``);
}

if (added.length) {
  md.push(`## Added`);
  md.push(``);
  for (const c of added.slice(0, 100)) md.push(`- \`${c.name}\`@${c.version}`);
  if (added.length > 100) md.push(`- …and ${added.length - 100} more`);
  md.push(``);
}
if (changed.length) {
  md.push(`## Version changed`);
  md.push(``);
  for (const c of changed.slice(0, 100)) md.push(`- \`${c.name}\` ${c.from} → ${c.to}`);
  if (changed.length > 100) md.push(`- …and ${changed.length - 100} more`);
  md.push(``);
}
if (removed.length) {
  md.push(`## Removed`);
  md.push(``);
  for (const c of removed.slice(0, 100)) md.push(`- \`${c.name}\`@${c.version}`);
  if (removed.length > 100) md.push(`- …and ${removed.length - 100} more`);
  md.push(``);
}

writeFileSync(resolve(OUT_DIR, "report.md"), md.join("\n"));
writeFileSync(
  resolve(OUT_DIR, "violations.txt"),
  violations.map((v) => `${v.name}@${v.kind === "upgraded" ? `${v.from}->${v.to}` : v.version} :: ${v.severity}`).join("\n"),
);

console.log(
  `SBOM diff: +${added.length} added, ~${changed.length} changed, -${removed.length} removed, ${violations.length} high/critical violations.`,
);

if (!advisories) {
  console.warn(`⚠ ${AUDIT} not found — vulnerability gating skipped.`);
}

if (violations.length && process.env.ALLOW_FAIL !== "1") {
  console.error(`\n❌ New high/critical packages introduced:`);
  for (const v of violations) {
    const ver = v.kind === "upgraded" ? `${v.from} → ${v.to}` : v.version;
    console.error(`  - ${v.name}@${ver} (${v.kind}, ${v.severity})`);
  }
  process.exit(1);
}
