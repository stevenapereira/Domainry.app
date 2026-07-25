#!/usr/bin/env node
/**
 * Emit GitHub PR annotations for failing tests in the live place_bid
 * regression suite, with a short redacted Supabase diagnostic block.
 *
 * Inputs (all optional; missing files are skipped):
 *   --junit  <path>  vitest JUnit XML (default: artifacts/vitest-junit.xml)
 *   --log    <path>  vitest console log (default: artifacts/vitest.log)
 *   --source <path>  regression source (default:
 *                    src/lib/__tests__/place-bid-rls.regression.test.ts)
 *
 * Output: `::error file=...,line=...,title=...::<message>` lines on stdout,
 * which GitHub Actions converts into PR file-level annotations. Any log
 * lines echoed here are ALSO run through the redactor so nothing that
 * leaks into the annotation surface exposes secrets.
 *
 * This script never throws — CI must keep going if parsing fails.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { createRedactor, loadRedactionConfig } from "./redaction.mjs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i], process.argv[i + 1]);
}
const JUNIT = args.get("--junit") ?? "artifacts/vitest-junit.xml";
const LOG = args.get("--log") ?? "artifacts/vitest.log";
const SOURCE =
  args.get("--source") ?? "src/lib/__tests__/place-bid-rls.regression.test.ts";
// Directory the rerunner writes per-attempt files into. Defaults to the
// folder that holds the canonical junit so callers rarely need to pass it.
const ATTEMPTS_DIR = args.get("--attempts-dir") ?? dirname(JUNIT);


const TARGET_FILE_HINT = "place-bid-rls.regression.test.ts";

// ---------- redaction (shared, config-driven) ----------

let redact = (s) => String(s ?? "");
try {
  const cfg = loadRedactionConfig();
  redact = createRedactor(cfg);
  console.error(`[annotate] redaction config v${cfg.version}`);
} catch (err) {
  console.error(`[annotate] redaction config unavailable: ${err?.message ?? err}`);
}

// GitHub Actions workflow-command escaping (multiline messages become %0A).
function ghEscape(s) {
  return String(s)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A")
    .replace(/:/g, "%3A")
    .replace(/,/g, "%2C");
}

function readFileSafe(path) {
  try {
    if (!existsSync(path)) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// ---------- locate `it("…")` lines in the regression source ----------
//
// We map JUnit testcase names back to their line number by scanning the
// source for `it("<name>"` / `it('<name>'` occurrences. This is cheap and
// good enough for a stable regression file; if a name changes and the
// map misses, we fall back to line 1 so the annotation still surfaces.

function buildItLineIndex(sourceText) {
  const index = new Map();
  if (!sourceText) return index;
  const lines = sourceText.split(/\r?\n/);
  const re = /\bit(?:\.\w+)?\(\s*(["'`])((?:\\.|(?!\1).)*?)\1/;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (m) index.set(m[2], i + 1);
  }
  return index;
}

// ---------- parse JUnit for failing testcases ----------

function parseJUnitFailures(xml) {
  if (!xml) return [];
  const failures = [];
  // <testcase name="..." classname="..."> ... <failure ...>...</failure> </testcase>
  const caseRe = /<testcase\b([^>]*)>([\s\S]*?)<\/testcase>/g;
  const attrRe = /(\w[\w:-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = caseRe.exec(xml)) !== null) {
    const [, attrsRaw, inner] = m;
    if (!/<failure\b/.test(inner) && !/<error\b/.test(inner)) continue;
    const attrs = {};
    let a;
    while ((a = attrRe.exec(attrsRaw)) !== null) attrs[a[1]] = a[2];
    const failRe = /<(?:failure|error)\b([^>]*)>([\s\S]*?)<\/(?:failure|error)>/;
    const f = failRe.exec(inner);
    const failAttrs = {};
    if (f) {
      let b;
      const ar = /(\w[\w:-]*)\s*=\s*"([^"]*)"/g;
      while ((b = ar.exec(f[1])) !== null) failAttrs[b[1]] = b[2];
    }
    const body = f?.[2] ?? "";
    // Un-escape the essentials so redaction/output reads cleanly.
    const message = (failAttrs.message ?? "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    const detail = body
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    failures.push({
      name: attrs.name ?? "(unknown)",
      classname: attrs.classname ?? "",
      message,
      detail,
    });
  }
  return failures;
}

// ---------- redacted Supabase diagnostics snippet ----------

const DIAG_MARKERS = [
  /\[classify decision=/,      // our own classifier line
  /retry-ruleset/,             // ruleset banner from withRetries
  /place-bid regression/,      // withRetries console.warn prefix
  /PostgrestError/i,
  /AuthApiError/i,
  /status(?:Code)?=\d{3}/,
  /code=42501/,
  /row-level security/i,
  /Bid must be at least|amount must be positive|Auction (is closed|has ended|has not started|not found)|Cannot bid on your own|banned from bidding|Max bid cannot be less/,
];

function extractDiagnostics(logText, maxLines = 40) {
  if (!logText) return "(no vitest.log available)";
  const lines = logText.split(/\r?\n/);
  const hits = [];
  for (const line of lines) {
    if (DIAG_MARKERS.some((r) => r.test(line))) hits.push(line);
    if (hits.length >= maxLines) break;
  }
  if (hits.length === 0) return "(no Supabase diagnostic markers found in vitest.log)";
  return redact(hits.join("\n"));
}

// ---------- main ----------

// ---------- discover per-attempt artifacts from the rerunner ----------
//
// run-place-bid-with-reruns.mjs writes:
//   $ARTIFACTS/place-bid-attempt-<N>.log
//   $ARTIFACTS/place-bid-attempt-<N>-junit.xml
// and then copies the LAST attempt's files onto the canonical
// vitest.log / vitest-junit.xml paths. To make annotations trace which
// retry produced which failure, we walk every attempt file we can find
// and label each annotation with `attempt N/total`. When no per-attempt
// files exist (e.g. someone ran vitest directly) we fall back to the
// canonical single-file inputs so behaviour is unchanged.

function discoverAttempts() {
  const attempts = [];
  try {
    if (existsSync(ATTEMPTS_DIR)) {
      const re = /^place-bid-attempt-(\d+)(-junit\.xml|\.log)$/;
      const byN = new Map();
      for (const entry of readdirSync(ATTEMPTS_DIR)) {
        const m = re.exec(entry);
        if (!m) continue;
        const n = parseInt(m[1], 10);
        const rec = byN.get(n) ?? { n, junit: null, log: null };
        if (m[2] === "-junit.xml") rec.junit = join(ATTEMPTS_DIR, entry);
        else rec.log = join(ATTEMPTS_DIR, entry);
        byN.set(n, rec);
      }
      for (const rec of [...byN.values()].sort((a, b) => a.n - b.n)) {
        attempts.push(rec);
      }
    }
  } catch {
    /* fall through to canonical fallback */
  }
  if (attempts.length === 0) {
    attempts.push({ n: 1, junit: JUNIT, log: LOG });
  }
  return attempts;
}

const source = readFileSafe(SOURCE);
const itLines = buildItLineIndex(source);
const attempts = discoverAttempts();
const totalAttempts = attempts.length;

let totalFailures = 0;

// One aggregated summary annotation up top so the PR shows the shape of
// the rerun before drilling into individual assertions.
const canonicalLog = readFileSafe(LOG);
const summaryDiag = extractDiagnostics(canonicalLog);
const attemptList = attempts.map((a) => `#${a.n}`).join(", ");
process.stdout.write(
  `::notice file=${SOURCE},title=place_bid rerun surface::${ghEscape(
    `Annotator scanned ${totalAttempts} attempt(s): ${attemptList}. ` +
      `Canonical log: ${basename(LOG)}.`,
  )}\n`,
);

for (const attempt of attempts) {
  const junitXml = readFileSafe(attempt.junit);
  const logText = readFileSafe(attempt.log);
  const attemptDiag = extractDiagnostics(logText);
  const failures = parseJUnitFailures(junitXml).filter(
    (f) =>
      /place[_ -]?bid/i.test(f.classname) ||
      /place[_ -]?bid/i.test(f.name) ||
      (f.detail && f.detail.includes(TARGET_FILE_HINT)),
  );
  if (failures.length === 0) continue;

  totalFailures += failures.length;
  const attemptTag = `attempt ${attempt.n}/${totalAttempts}`;

  const header =
    `place_bid live regression — ${attemptTag}: ${failures.length} failing test(s).\n` +
    `Source: ${SOURCE}\n` +
    `Attempt log: ${attempt.log ?? "(missing)"}\n` +
    `--- redacted Supabase diagnostics (${attemptTag}) ---\n${attemptDiag}`;

  process.stdout.write(
    `::error file=${SOURCE},title=${ghEscape(
      `place_bid live regression failed (${attemptTag})`,
    )}::${ghEscape(header)}\n`,
  );

  for (const f of failures) {
    const line = itLines.get(f.name) ?? 1;
    const bodyParts = [
      `rerun: ${attemptTag}`,
      f.message ? `message: ${f.message}` : null,
      f.detail ? `detail:\n${f.detail.trim().slice(0, 4000)}` : null,
      `--- redacted diagnostics (${attemptTag}) ---\n${attemptDiag}`,
    ].filter(Boolean);
    const body = redact(bodyParts.join("\n\n"));
    const title = `place_bid [${attemptTag}]: ${f.name}`.slice(0, 180);
    process.stdout.write(
      `::error file=${SOURCE},line=${line},title=${ghEscape(title)}::${ghEscape(body)}\n`,
    );
  }
}

if (totalFailures === 0) {
  process.stdout.write(
    `::notice file=${SOURCE}::place_bid annotator ran across ${totalAttempts} attempt(s); no failing testcases matched.\n`,
  );
}

// Also make sure the top-level summary diagnostic doesn't get lost even
// when every attempt's junit lacked a place_bid failure (unlikely, but
// keeps the surface identical to the previous single-file behaviour).
if (totalFailures === 0 && summaryDiag && !summaryDiag.startsWith("(no ")) {
  process.stdout.write(
    `::notice file=${SOURCE},title=place_bid diagnostics (canonical log)::${ghEscape(summaryDiag)}\n`,
  );
}

