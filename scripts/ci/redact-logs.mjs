#!/usr/bin/env node
/**
 * Redacts sensitive data from CI log/trace files in place before upload.
 *
 * Rules live in a versioned config: scripts/ci/redaction-config.json
 * (schema: scripts/ci/redaction-config.schema.json). To change what gets
 * scrubbed, edit that config and bump its `version` field — do not edit
 * this script.
 *
 * Usage:
 *   node scripts/ci/redact-logs.mjs [--dry-run] <file> [<file> ...]
 *
 * --dry-run reports per-pattern and per-literal-env-var hit counts and byte
 * deltas without modifying any file. Emits a `::notice::` per file plus a
 * total summary; exits 0 even when hits are found so it can be used as a
 * preview step (`if: always()`) without failing the job.
 *
 * Files are rewritten in place in normal mode. Missing files are ignored.
 * This script must never throw — CI depends on it running best-effort even
 * on partial input.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRedactor, loadRedactionConfig, analyzeRedactions } from "./redaction.mjs";

const args = process.argv.slice(2);
const wantHelp = args.includes("--help") || args.includes("-h");
const dryRun = args.includes("--dry-run");
const files = args.filter((a) => a !== "--dry-run" && a !== "--help" && a !== "-h");

function printHelp() {
  const lines = [
    "Usage:",
    "  node scripts/ci/redact-logs.mjs [options] <file> [<file> ...]",
    "",
    "Redacts sensitive data from CI log/trace files in place before upload.",
    "Rules live in scripts/ci/redaction-config.json (schema: redaction-config.schema.json).",
    "Edit that config — not this script — to change what gets scrubbed, and bump its `version`.",
    "",
    "Options:",
    "  -h, --help       Print this help and exit 0.",
    "  --dry-run        Report what WOULD be redacted; never write to disk.",
    "                   Exits 0 even when hits are found, so it is safe as a",
    "                   preview step (e.g. `if: always()`).",
    "",
    "Modes:",
    "  (default)        Rewrites each file in place with all matches replaced.",
    "                   Prints `<file>: <before> → <after> bytes (<removed> redacted)`.",
    "  --dry-run        Reads each file, runs the same rules non-destructively,",
    "                   and prints per-file + aggregate hit counts + a summary",
    "                   line + a single `::notice::` GitHub annotation.",
    "",
    "Filters / rule types (defined in redaction-config.json):",
    "  pattern[<id>]    Regex rule from the `patterns` array. Applied in",
    "                   declaration order; earlier patterns can consume text",
    "                   later patterns would have matched (e.g. `auth-headers`",
    "                   subsumes `bearer-token` inside `Authorization:` lines).",
    "  literal[<ENV>]   Exact-string rule from `literalEnvVars`. The literal",
    "                   value is read from the named env var at runtime; hits",
    "                   are grouped by env-var name so counts stay useful",
    "                   without revealing the secret itself. Also matches the",
    "                   URL-encoded form of the value.",
    "",
    "What “hit counts” mean:",
    "  A hit = one match of a single rule against the working text at the",
    "  moment that rule runs. Because rules run sequentially and mutate the",
    "  working text, later rules see the already-redacted output — a value",
    "  consumed by an earlier rule will show 0 hits on the later rule, not a",
    "  duplicate. Totals reported by --dry-run are the exact number of",
    "  substitutions the non-dry-run pass would perform on the same input.",
    "",
    "Exit codes:",
    "  0  Always. Missing files are logged and skipped; per-file errors are",
    "     logged to stderr but never abort the run — CI depends on this",
    "     script being best-effort.",
    "",
    "Examples:",
    "  node scripts/ci/redact-logs.mjs artifacts/*.log",
    "  node scripts/ci/redact-logs.mjs --dry-run artifacts/place-bid-*.json",
  ];
  console.log(lines.join("\n"));
}

if (wantHelp) {
  printHelp();
  process.exit(0);
}

if (files.length === 0) {
  console.error("[redact-logs] no files provided (run with --help for usage)");
  process.exit(0);
}

let cfg;
try {
  cfg = loadRedactionConfig();
} catch (err) {
  console.error(`[redact-logs] ${err?.message ?? err}`);
  process.exit(0);
}

const modeTag = dryRun ? " (dry-run)" : "";
console.log(
  `[redact-logs] using redaction config v${cfg.version} (${cfg.patterns.length} patterns)${modeTag}`,
);

if (dryRun) {
  const totals = new Map(); // key -> { kind, id/envVar, hits }
  const bump = (kind, key, hits) => {
    if (hits <= 0) return;
    const k = `${kind}:${key}`;
    const prev = totals.get(k);
    if (prev) prev.hits += hits;
    else totals.set(k, { kind, key, hits });
  };

  let scanned = 0;
  let totalBytesBefore = 0;
  let totalBytesRemoved = 0;
  let totalHits = 0;

  for (const file of files) {
    try {
      if (!existsSync(file)) {
        console.log(`[redact-logs] skip missing: ${file}`);
        continue;
      }
      const input = readFileSync(file, "utf8");
      const report = analyzeRedactions(input, cfg);
      scanned += 1;
      totalBytesBefore += report.bytesBefore;
      totalBytesRemoved += report.bytesRemoved;
      totalHits += report.totalHits;

      const patternLines = report.patterns
        .filter((p) => p.hits > 0)
        .map((p) => `    - pattern[${p.id}]: ${p.hits}`);
      const literalLines = report.literals
        .filter((l) => l.hits > 0)
        .map((l) => `    - literal[${l.envVar}]: ${l.hits}`);

      for (const p of report.patterns) bump("pattern", p.id, p.hits);
      for (const l of report.literals) bump("literal", l.envVar, l.hits);

      if (report.totalHits === 0) {
        console.log(`[redact-logs] ${file}: clean (${report.bytesBefore} bytes, no redactions)`);
      } else {
        console.log(
          `[redact-logs] ${file}: ${report.totalHits} hit(s), would remove ${report.bytesRemoved} byte(s)`,
        );
        for (const line of [...literalLines, ...patternLines]) console.log(line);
      }
    } catch (err) {
      console.error(`[redact-logs] failed on ${file}: ${err?.message ?? err}`);
    }
  }

  console.log(
    `[redact-logs] dry-run summary: scanned ${scanned} file(s), ${totalHits} total hit(s), would remove ${totalBytesRemoved} of ${totalBytesBefore} byte(s)`,
  );
  const perRule = [...totals.values()].sort((a, b) => b.hits - a.hits);
  if (perRule.length > 0) {
    console.log(`[redact-logs] per-rule totals:`);
    for (const r of perRule) console.log(`    - ${r.kind}[${r.key}]: ${r.hits}`);
  }
  // Surface a single, log-visible annotation for the PR view.
  console.log(
    `::notice::redact-logs dry-run — ${totalHits} redaction hit(s) across ${scanned} file(s); no files modified.`,
  );
  process.exit(0);
}

const redact = createRedactor(cfg);
for (const file of files) {
  try {
    if (!existsSync(file)) {
      console.log(`[redact-logs] skip missing: ${file}`);
      continue;
    }
    const before = readFileSync(file, "utf8");
    const after = redact(before);
    writeFileSync(file, after, "utf8");
    console.log(
      `[redact-logs] ${file}: ${before.length} → ${after.length} bytes (${
        before.length - after.length
      } redacted)`,
    );
  } catch (err) {
    console.error(`[redact-logs] failed on ${file}: ${err?.message ?? err}`);
  }
}
