#!/usr/bin/env node
/**
 * Validate .security/allowlist.json against .security/allowlist.schema.json.
 *
 * Strict checks (any failure = exit 1):
 *   - Unknown/misspelled top-level or entry fields.
 *   - Missing required fields (reason, expires) or missing key combo
 *     (advisoryId OR package+cve).
 *   - Malformed advisoryId, cve, expires (regex-enforced by schema).
 *   - `expires` is not a real calendar date (e.g. 2026-02-31).
 *   - `expires` is in the past (allowlist entries must be reviewed BEFORE
 *     they expire; keeping stale ones passes the CI silently otherwise).
 *
 * Warns (non-fatal):
 *   - `expires` within 14 days — flag entries about to lapse so someone
 *     picks them up on the next PR.
 *
 * Uses Ajv (already a common transitive dep; installed lazily via npx
 * fallback so the workflow doesn't need to add a project dependency).
 */

import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const SCHEMA_PATH = process.argv[2] ?? ".security/allowlist.schema.json";
const FILE_PATH = process.argv[3] ?? ".security/allowlist.json";

if (!existsSync(FILE_PATH)) {
  console.error(`::error file=${FILE_PATH}::allowlist file not found`);
  process.exit(1);
}
if (!existsSync(SCHEMA_PATH)) {
  console.error(`::error file=${SCHEMA_PATH}::schema file not found`);
  process.exit(1);
}

let Ajv;
try {
  Ajv = require("ajv");
} catch {
  console.error(
    "::error::ajv not installed. Add `ajv` as a devDependency, or run `bun add -d ajv`.",
  );
  process.exit(1);
}

const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8"));
const data = JSON.parse(readFileSync(FILE_PATH, "utf8"));

const ajv = new (Ajv.default ?? Ajv)({
  allErrors: true,
  strict: false,
  allowUnionTypes: true,
});
const validate = ajv.compile(schema);
let ok = true;

if (!validate(data)) {
  ok = false;
  for (const err of validate.errors ?? []) {
    const where = `${FILE_PATH}${err.instancePath || ""}`;
    let msg = err.message ?? "invalid";
    if (err.keyword === "additionalProperties") {
      msg = `unknown field '${err.params.additionalProperty}' (typo? remove or fix)`;
    } else if (err.keyword === "anyOf") {
      msg = "entry must set 'advisoryId' or both 'package' and 'cve'";
    } else if (err.keyword === "pattern" && err.instancePath.endsWith("/expires")) {
      msg = "'expires' must be YYYY-MM-DD";
    } else if (err.keyword === "pattern" && err.instancePath.endsWith("/advisoryId")) {
      msg = "'advisoryId' must match GHSA-xxxx-xxxx-xxxx";
    } else if (err.keyword === "pattern" && err.instancePath.endsWith("/cve")) {
      msg = "'cve' must match CVE-YYYY-NNNN[NNN]";
    }
    console.error(`::error file=${FILE_PATH}::${where}: ${msg}`);
  }
}

// Extra semantic checks the JSON Schema can't express.
const today = new Date();
const todayStr = today.toISOString().slice(0, 10);
const WARN_WINDOW_DAYS = 14;

const suppressions = Array.isArray(data?.suppressions) ? data.suppressions : [];
suppressions.forEach((entry, i) => {
  const at = `${FILE_PATH}#/suppressions/${i}`;
  const exp = entry?.expires;
  if (typeof exp !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(exp)) return; // schema already flagged

  // Real calendar date check: reject 2026-02-31 etc.
  const [y, m, d] = exp.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const roundtrip =
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d;
  if (!roundtrip) {
    console.error(`::error file=${FILE_PATH}::${at}: 'expires' (${exp}) is not a real calendar date`);
    ok = false;
    return;
  }

  if (exp < todayStr) {
    console.error(
      `::error file=${FILE_PATH}::${at}: 'expires' (${exp}) is in the past — review and re-affirm or remove`,
    );
    ok = false;
    return;
  }

  const days = Math.round((dt.getTime() - today.getTime()) / 86_400_000);
  if (days <= WARN_WINDOW_DAYS) {
    console.warn(
      `::warning file=${FILE_PATH}::${at}: 'expires' (${exp}) is within ${WARN_WINDOW_DAYS} days — plan review now`,
    );
  }
});

// Reject duplicate entries (same GHSA or same package+cve).
const seen = new Map();
suppressions.forEach((entry, i) => {
  const keys = [];
  if (entry?.advisoryId) keys.push(`ghsa:${entry.advisoryId}`);
  if (entry?.package && entry?.cve) keys.push(`pkg:${entry.package}:${entry.cve}`);
  for (const k of keys) {
    if (seen.has(k)) {
      console.error(
        `::error file=${FILE_PATH}::#/suppressions/${i}: duplicate suppression key '${k}' (already at #/suppressions/${seen.get(k)})`,
      );
      ok = false;
    } else {
      seen.set(k, i);
    }
  }
});

if (!ok) {
  console.error(`\nFAIL: ${FILE_PATH} failed schema validation.`);
  process.exit(1);
}
console.log(`OK: ${FILE_PATH} valid (${suppressions.length} suppression(s)).`);
