#!/usr/bin/env node
/**
 * Emits a redacted JSON summary of transient-error markers found in each
 * place_bid attempt log (as written by run-place-bid-with-reruns.mjs) and
 * appends it to $GITHUB_STEP_SUMMARY inside a fenced ```json block.
 *
 * Intended to run on failure() after the rerunner. Silently no-ops when no
 * per-attempt files exist so it's safe to leave wired in.
 *
 * Inputs:
 *   --dir <path>   default: artifacts
 *
 * Output: writes to $GITHUB_STEP_SUMMARY (or stdout when unset for local runs).
 * All excerpts are passed through the shared redactor before being emitted.
 */
import { readFileSync, existsSync, readdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createRedactor, loadRedactionConfig } from "./redaction.mjs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i], process.argv[i + 1]);
}
const DIR = args.get("--dir") ?? "artifacts";

let redact = (s) => String(s ?? "");
try {
  const cfg = loadRedactionConfig();
  redact = createRedactor(cfg);
  process.stderr.write(`[summarize-attempts] redaction config v${cfg.version}\n`);
} catch (err) {
  process.stderr.write(`[summarize-attempts] redaction config unavailable: ${err?.message ?? err}\n`);
}

// Markers we treat as evidence of a transient/retryable failure. Keep this
// in sync with run-place-bid-with-reruns.mjs and the regression classifier.
const MARKERS = [
  { id: "classify_retry",   label: "classifier: retry",         re: /\[classify decision=retry[^\]]*\]/g },
  { id: "classify_failfast",label: "classifier: fail-fast",     re: /\[classify decision=fail-fast[^\]]*\]/g },
  { id: "http_5xx",         label: "HTTP 5xx",                  re: /\bstatus(?:Code)?=5\d{2}\b|\bHTTP\/\d\.?\d?\s+5\d{2}\b/g },
  { id: "http_429",         label: "HTTP 429 (rate limit)",     re: /\bstatus(?:Code)?=429\b|\b429\s+Too Many Requests\b/gi },
  { id: "econn_reset",      label: "ECONNRESET / ECONNREFUSED", re: /\bECONN(?:RESET|REFUSED|ABORTED)\b/g },
  { id: "etimedout",        label: "ETIMEDOUT / timeout",       re: /\bETIMEDOUT\b|\brequest timed out\b|\bTimeoutError\b/gi },
  { id: "fetch_failed",     label: "fetch failed",              re: /\b(?:TypeError: fetch failed|network error|socket hang up)\b/gi },
  { id: "supabase_5xx",     label: "Supabase 5xx / bad gateway",re: /\b(?:PostgrestError|FetchError)\b[^\n]*\b5\d{2}\b|\b502 Bad Gateway\b|\b503 Service Unavailable\b/g },
];

function readFileSafe(path) {
  try {
    if (!existsSync(path)) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function discoverAttempts(dir) {
  const attempts = [];
  if (!existsSync(dir)) return attempts;
  const re = /^place-bid-attempt-(\d+)(-junit\.xml|\.log)$/;
  const byN = new Map();
  for (const entry of readdirSync(dir)) {
    const m = re.exec(entry);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    const rec = byN.get(n) ?? { n, junit: null, log: null };
    if (m[2] === "-junit.xml") rec.junit = join(dir, entry);
    else rec.log = join(dir, entry);
    byN.set(n, rec);
  }
  for (const rec of [...byN.values()].sort((a, b) => a.n - b.n)) {
    attempts.push(rec);
  }
  return attempts;
}

function summarizeAttempt(attempt) {
  const text = readFileSafe(attempt.log) ?? "";
  const marker_counts = {};
  const samples = {};
  let total = 0;
  for (const marker of MARKERS) {
    // Reset lastIndex — MARKERS regexes are shared across attempts.
    marker.re.lastIndex = 0;
    const hits = text.match(marker.re) ?? [];
    if (hits.length === 0) continue;
    marker_counts[marker.id] = hits.length;
    total += hits.length;
    // Keep a small redacted sample (first two hits, trimmed) to aid triage
    // without dumping the full log into the summary surface.
    samples[marker.id] = hits.slice(0, 2).map((s) => redact(s.trim()).slice(0, 240));
  }

  // Whole-attempt verdict mirrors the rerunner's own logic.
  const hasClassifier = /\[classify decision=/.test(text);
  const hasFailFast = /\[classify decision=fail-fast\b/.test(text);
  const hasRetry = /\[classify decision=retry\b/.test(text);
  const verdict = !hasClassifier
    ? "no-classifier-output"
    : hasFailFast
      ? "fail-fast"
      : hasRetry
        ? "transient-only"
        : "unclassified";

  return {
    attempt: attempt.n,
    log: attempt.log,
    junit: attempt.junit,
    log_bytes: text.length,
    verdict,
    total_marker_hits: total,
    marker_counts,
    samples,
  };
}

const attempts = discoverAttempts(DIR);
if (attempts.length === 0) {
  process.stderr.write(`[summarize-attempts] no attempt files under ${DIR} — skipping.\n`);
  process.exit(0);
}

const summary = {
  schema: "place-bid-attempt-summary/v1",
  generated_at: new Date().toISOString(),
  artifacts_dir: DIR,
  attempts_scanned: attempts.length,
  markers: MARKERS.map((m) => ({ id: m.id, label: m.label })),
  attempts: attempts.map(summarizeAttempt),
};

// Fully re-redact the serialized JSON as a belt-and-braces pass in case any
// literal (URL/email/key) survived inside a code path we didn't sample.
const json = redact(JSON.stringify(summary, null, 2));

const md = [
  "## 🔎 place_bid transient-error summary",
  "",
  `- Attempts scanned: **${summary.attempts_scanned}**`,
  `- Verdicts: ${summary.attempts.map((a) => `#${a.attempt}=\`${a.verdict}\``).join(", ") || "n/a"}`,
  "",
  "```json",
  json,
  "```",
  "",
].join("\n");

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  try {
    appendFileSync(summaryPath, md + "\n", "utf8");
  } catch (err) {
    process.stderr.write(`[summarize-attempts] could not write step summary: ${err?.message ?? err}\n`);
    process.stdout.write(md + "\n");
  }
} else {
  process.stdout.write(md + "\n");
}
