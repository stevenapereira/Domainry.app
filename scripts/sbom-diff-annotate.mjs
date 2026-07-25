#!/usr/bin/env node
// Emit GitHub Check annotations for SBOM diff violations so PR reviewers
// see failures inline on the Files changed tab instead of hunting through
// artifacts or step summaries.
//
// Reads sbom-diff/report.json produced by scripts/sbom-diff.mjs and prints
// GitHub workflow commands (::error / ::warning) that the Actions runner
// converts into check annotations attached to package.json / bun.lock.
//
// Annotation targeting:
//   1. Direct dep declared in package.json  → annotate that exact line.
//   2. Otherwise if bun.lock (text) exists  → annotate first line mentioning
//      the package name (transitive).
//   3. Fallback                             → package.json line 1.
//
// Env:
//   REPORT_PATH  default sbom-diff/report.json
//   PACKAGE_JSON default package.json
//   LOCKFILE     default bun.lock

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const REPORT_PATH = process.env.REPORT_PATH || "sbom-diff/report.json";
const PACKAGE_JSON = process.env.PACKAGE_JSON || "package.json";
const LOCKFILE = process.env.LOCKFILE || "bun.lock";

if (!existsSync(resolve(REPORT_PATH))) {
  console.log(`No SBOM diff report at ${REPORT_PATH} — no annotations to emit.`);
  process.exit(0);
}

const report = JSON.parse(readFileSync(resolve(REPORT_PATH), "utf8"));
const violations = report.violations || [];
const added = Array.isArray(report.added) ? report.added : [];
const removed = Array.isArray(report.removed) ? report.removed : [];
const changed = Array.isArray(report.changed) ? report.changed : [];

if (!violations.length && !added.length && !removed.length && !changed.length) {
  console.log("SBOM diff clean — no annotations to emit.");
  process.exit(0);
}

const pkgLines = existsSync(resolve(PACKAGE_JSON))
  ? readFileSync(resolve(PACKAGE_JSON), "utf8").split("\n")
  : null;
const lockLines = existsSync(resolve(LOCKFILE))
  ? readFileSync(resolve(LOCKFILE), "utf8").split("\n")
  : null;

// Escape workflow command values (%, \r, \n, :, ,) per GitHub Actions spec.
const esc = (s) =>
  String(s)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A")
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");

function findInPackageJson(name) {
  if (!pkgLines) return null;
  const needle = `"${name}"`;
  for (let i = 0; i < pkgLines.length; i++) {
    const line = pkgLines[i];
    if (line.includes(needle) && /:\s*"/.test(line)) {
      return { file: PACKAGE_JSON, line: i + 1, direct: true };
    }
  }
  return null;
}

function findInLockfile(name) {
  if (!lockLines) return null;
  const patterns = [`"${name}@`, `"${name}"`];
  for (let i = 0; i < lockLines.length; i++) {
    const line = lockLines[i];
    if (patterns.some((p) => line.includes(p))) {
      return { file: LOCKFILE, line: i + 1, direct: false };
    }
  }
  return null;
}

function locate(name) {
  return (
    findInPackageJson(name) ||
    findInLockfile(name) || { file: PACKAGE_JSON, line: 1, direct: false }
  );
}

function emit(level, loc, title, msg) {
  console.log(
    `::${level} file=${esc(loc.file)},line=${loc.line},title=${esc(title)}::${esc(msg)}`,
  );
}

// Violations are annotated at ERROR level with old→new explicit in the title
// and message so PR reviewers see the exact version transition inline.
let violationCount = 0;
const violated = new Set();
for (const v of violations) {
  violated.add(v.name);
  const loc = locate(v.name);
  const change =
    v.kind === "upgraded" ? `${v.from} → ${v.to}` : `added @ ${v.version || "?"}`;
  const title = `SBOM ${v.severity.toUpperCase()}: ${v.name} ${change}`;
  const msg =
    `${v.name} ${change} (${v.kind}) carries a ${v.severity} advisory. ` +
    (loc.direct
      ? `Declared directly in ${PACKAGE_JSON} — pin/upgrade to a patched version or remove.`
      : `Introduced as a transitive dep via ${LOCKFILE} — upgrade the parent or add an override.`);
  emit("error", loc, title, msg);
  violationCount++;
}

// Non-violating version changes get NOTICE annotations so reviewers can see
// every old→new transition inline without the build going red for them.
let changeCount = 0;
for (const c of changed) {
  if (violated.has(c.name)) continue; // already annotated with severity
  const loc = locate(c.name);
  const title = `SBOM changed: ${c.name} ${c.from} → ${c.to}`;
  const msg =
    `${c.name}: ${c.from || "?"} → ${c.to || "?"} ` +
    (loc.direct
      ? `(direct dep in ${PACKAGE_JSON}).`
      : `(transitive via ${LOCKFILE}).`);
  emit("notice", loc, title, msg);
  changeCount++;
}

// Added / removed as notices so the check surface tells the full story.
let addedCount = 0;
for (const c of added) {
  if (violated.has(c.name)) continue;
  const loc = locate(c.name);
  emit(
    "notice",
    loc,
    `SBOM added: ${c.name}@${c.version || "?"}`,
    `New dependency ${c.name}@${c.version || "?"} ${loc.direct ? "(direct)" : "(transitive)"}.`,
  );
  addedCount++;
}

let removedCount = 0;
for (const c of removed) {
  // Removed packages no longer exist in package.json/bun.lock; anchor at line 1.
  emit(
    "notice",
    { file: PACKAGE_JSON, line: 1, direct: false },
    `SBOM removed: ${c.name}@${c.version || "?"}`,
    `Dependency ${c.name}@${c.version || "?"} removed since baseline.`,
  );
  removedCount++;
}

// Single top-level summary so the PR "Checks" tab surfaces the totals.
const summaryTitle = violationCount
  ? "SBOM diff: new high/critical dependencies"
  : "SBOM diff: dependency changes";
const summaryMsg =
  `${violationCount} violation(s); ${changeCount} version change(s); ` +
  `${addedCount} added; ${removedCount} removed. See annotations and the sbom-diff artifact for details.`;
console.log(
  `::${violationCount ? "error" : "notice"} title=${esc(summaryTitle)}::${esc(summaryMsg)}`,
);

// Informational — the sbom-diff step already fails the build on violations.
process.exit(0);

