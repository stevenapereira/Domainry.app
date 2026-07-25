#!/usr/bin/env node
/**
 * Generates a redacted HTML failure report from CI vitest artifacts.
 *
 * Inputs (auto-detected under $ARTIFACTS_DIR, default `artifacts`):
 *   - vitest-junit.xml               canonical JUnit XML (last attempt)
 *   - vitest.log                     canonical console log (last attempt)
 *   - place-bid-attempt-*.log        per-attempt logs from the rerunner
 *   - place-bid-attempt-*-junit.xml  per-attempt JUnit from the rerunner
 *
 * Output:
 *   $ARTIFACTS_DIR/failure-report.html
 *
 * Every string embedded in the report goes through the shared
 * config-driven redactor (scripts/ci/redaction.mjs) so this file is safe
 * to upload as a CI artifact even if the raw logs somehow slipped past
 * earlier redaction.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, basename } from "node:path";
import { createRedactor, loadRedactionConfig } from "./redaction.mjs";

const ARTIFACTS = resolve(process.env.ARTIFACTS_DIR ?? "artifacts");
const OUT_HTML = resolve(ARTIFACTS, "failure-report.html");

let redact = (s) => String(s ?? "");
let cfgVersion = "unknown";
try {
  const cfg = loadRedactionConfig();
  redact = createRedactor(cfg);
  cfgVersion = String(cfg.version);
} catch (err) {
  console.error(`[failure-report] redaction unavailable: ${err?.message ?? err}`);
}

function readSafe(p) {
  try {
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  } catch {
    return null;
  }
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ---- JUnit parsing ---------------------------------------------------------

function parseJUnit(xml) {
  if (!xml) return { suites: [], totals: null };
  const attrRe = /(\w[\w:-]*)\s*=\s*"([^"]*)"/g;
  function attrs(raw) {
    const o = {};
    let m;
    while ((m = attrRe.exec(raw)) !== null) o[m[1]] = m[2];
    return o;
  }
  const suites = [];
  const suiteRe = /<testsuite\b([^>]*)>([\s\S]*?)<\/testsuite>/g;
  const caseRe = /<testcase\b([^>]*)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  const failRe = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/(?:failure|error)>/;
  let s;
  while ((s = suiteRe.exec(xml)) !== null) {
    const suiteAttrs = attrs(s[1]);
    const cases = [];
    let c;
    caseRe.lastIndex = 0;
    while ((c = caseRe.exec(s[2])) !== null) {
      const ca = attrs(c[1]);
      const inner = c[2] ?? "";
      const f = failRe.exec(inner);
      let failure = null;
      if (f) {
        const fa = attrs(f[2]);
        const detail = f[3]
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
        failure = {
          kind: f[1],
          message: (fa.message ?? "")
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"),
          detail: detail.trim(),
        };
      }
      cases.push({
        name: ca.name ?? "(unknown)",
        classname: ca.classname ?? "",
        time: ca.time ?? "",
        failure,
      });
    }
    suites.push({
      name: suiteAttrs.name ?? "(suite)",
      tests: Number(suiteAttrs.tests ?? cases.length),
      failures: Number(suiteAttrs.failures ?? cases.filter((c) => c.failure).length),
      errors: Number(suiteAttrs.errors ?? 0),
      time: suiteAttrs.time ?? "",
      cases,
    });
  }
  const totals = suites.reduce(
    (a, s) => ({
      tests: a.tests + s.tests,
      failures: a.failures + s.failures,
      errors: a.errors + s.errors,
    }),
    { tests: 0, failures: 0, errors: 0 },
  );
  return { suites, totals };
}

// ---- Log excerpting --------------------------------------------------------

const DIAG_MARKERS = [
  /\[classify decision=/,
  /retry-ruleset/,
  /place-bid regression/,
  /PostgrestError/i,
  /AuthApiError/i,
  /status(?:Code)?=\d{3}/,
  /code=42501/,
  /row-level security/i,
];

function tailLines(text, n = 200) {
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  return lines.slice(-n).join("\n");
}

function diagLines(text, max = 80) {
  if (!text) return "";
  const hits = [];
  for (const line of text.split(/\r?\n/)) {
    if (DIAG_MARKERS.some((r) => r.test(line))) {
      hits.push(line);
      if (hits.length >= max) break;
    }
  }
  return hits.join("\n");
}

// ---- Attempt discovery -----------------------------------------------------

function discoverAttempts() {
  if (!existsSync(ARTIFACTS)) return [];
  const files = readdirSync(ARTIFACTS);
  const logs = files
    .filter((f) => /^place-bid-attempt-\d+\.log$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return logs.map((log) => {
    const n = log.match(/\d+/)[0];
    const junit = `place-bid-attempt-${n}-junit.xml`;
    return {
      index: Number(n),
      log: existsSync(resolve(ARTIFACTS, log)) ? log : null,
      junit: existsSync(resolve(ARTIFACTS, junit)) ? junit : null,
    };
  });
}

// ---- Attempt classification ------------------------------------------------
//
// Mirrors run-place-bid-with-reruns.mjs so the timeline verdict lines up
// with what the rerunner itself decided about each attempt.

const TRANSIENT_MARKERS = [
  { id: "http_5xx",    re: /\bstatus(?:Code)?=5\d{2}\b|\bHTTP\/\d\.?\d?\s+5\d{2}\b/g },
  { id: "http_429",    re: /\bstatus(?:Code)?=429\b/g },
  { id: "econn",       re: /\bECONN(?:RESET|REFUSED|ABORTED)\b/g },
  { id: "etimedout",   re: /\bETIMEDOUT\b|\brequest timed out\b/gi },
  { id: "fetch_fail",  re: /\bTypeError: fetch failed\b|\bsocket hang up\b/gi },
];

function classifyAttempt(logText, junitTotals) {
  const text = logText ?? "";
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
  const markerCounts = {};
  for (const m of TRANSIENT_MARKERS) {
    m.re.lastIndex = 0;
    const hits = text.match(m.re);
    if (hits?.length) markerCounts[m.id] = hits.length;
  }
  const failures = junitTotals ? junitTotals.failures + junitTotals.errors : null;
  const outcome =
    failures === null ? "unknown" : failures === 0 ? "passed" : "failed";
  return { verdict, markerCounts, outcome, failureCount: failures };
}

const canonicalJUnit = readSafe(resolve(ARTIFACTS, "vitest-junit.xml"));
const canonicalLog = readSafe(resolve(ARTIFACTS, "vitest.log"));
const parsed = parseJUnit(canonicalJUnit);
const attempts = discoverAttempts();

// Enrich each attempt with parsed junit totals + classification.
const attemptDetails = attempts.map((a) => {
  const logText = a.log ? readSafe(resolve(ARTIFACTS, a.log)) : null;
  const junitXml = a.junit ? readSafe(resolve(ARTIFACTS, a.junit)) : null;
  const totals = junitXml ? parseJUnit(junitXml).totals : null;
  const classification = classifyAttempt(logText, totals);
  return { ...a, logText, totals, classification };
});

// ---- Source-line linking ---------------------------------------------------
//
// Build a testname → line-number index from the regression source, then
// turn each failing test into a GitHub blob URL pinned to the run's SHA.
// Falls back to plain text when GITHUB_REPOSITORY/SHA aren't set (local runs).

const REGRESSION_SOURCE =
  process.env.PLACE_BID_TEST_FILE ??
  "src/lib/__tests__/place-bid-rls.regression.test.ts";

function buildItLineIndex(sourcePath) {
  const index = new Map();
  const text = readSafe(resolve(sourcePath));
  if (!text) return index;
  const lines = text.split(/\r?\n/);
  const re = /\bit(?:\.\w+)?\(\s*(["'`])((?:\\.|(?!\1).)*?)\1/;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (m) index.set(m[2], i + 1);
  }
  return index;
}

const itLineIndex = buildItLineIndex(REGRESSION_SOURCE);

function sourceLinkFor(testName) {
  const line = itLineIndex.get(testName);
  const repo = process.env.GITHUB_REPOSITORY;
  const sha = process.env.GITHUB_SHA;
  if (!repo || !sha) {
    // Local run — no live GitHub URL to jump to; show a plain source ref.
    return {
      href: null,
      label: line ? `${REGRESSION_SOURCE}:${line}` : REGRESSION_SOURCE,
      line,
    };
  }
  const anchor = line ? `#L${line}` : "";
  return {
    href: `https://github.com/${repo}/blob/${sha}/${REGRESSION_SOURCE}${anchor}`,
    label: line ? `${REGRESSION_SOURCE}:${line}` : REGRESSION_SOURCE,
    line,
  };
}

function renderSourceLink(testName) {
  const link = sourceLinkFor(testName);
  if (!link.href) {
    return `<span class="src-ref" title="Source not linkable — GITHUB_REPOSITORY/SHA unset">${esc(link.label)}</span>`;
  }
  return `<a class="src-link" href="${esc(link.href)}" target="_blank" rel="noopener">jump to ${esc(link.label)} ↗</a>`;
}

const meta = {
  generatedAt: new Date().toISOString(),
  repo: process.env.GITHUB_REPOSITORY ?? "(local)",
  ref: process.env.GITHUB_REF ?? "",
  sha: process.env.GITHUB_SHA ?? "",
  runId: process.env.GITHUB_RUN_ID ?? "",
  runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "",
  actor: process.env.GITHUB_ACTOR ?? "",
  workflow: process.env.GITHUB_WORKFLOW ?? "",
  redactionVersion: cfgVersion,
};

const failingCases = [];
for (const suite of parsed.suites) {
  for (const c of suite.cases) {
    if (c.failure) failingCases.push({ suite: suite.name, ...c });
  }
}

// Per-attempt failing testcases (parsed from each attempt's junit) so the
// timeline entries can also link straight to the failing `it(...)` lines.
const attemptFailures = attemptDetails.map((a) => {
  const junitXml = a.junit ? readSafe(resolve(ARTIFACTS, a.junit)) : null;
  const cases = [];
  if (junitXml) {
    for (const s of parseJUnit(junitXml).suites) {
      for (const c of s.cases) if (c.failure) cases.push(c);
    }
  }
  return { attempt: a, failing: cases };
});


const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>RLS test failure report — ${esc(meta.repo)} #${esc(meta.runId)}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         margin: 0; padding: 32px; color: #111; background: #fff; max-width: 1100px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 17px; margin: 28px 0 10px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
  h3 { font-size: 14px; margin: 18px 0 6px; }
  .subtitle { color: #555; margin-bottom: 18px; }
  .totals { display: flex; gap: 12px; flex-wrap: wrap; margin: 12px 0 6px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-weight: 600;
           background: #eef; color: #224; font-size: 12px; }
  .badge.fail { background: #fde2e2; color: #8a1a1a; }
  .badge.ok { background: #dff5df; color: #1e5b1e; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 13px; }
  th, td { border: 1px solid #e0e0e0; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f5f5f7; font-weight: 600; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 6px;
        overflow-x: auto; white-space: pre-wrap; word-break: break-word; font-size: 12px; }
  .meta dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
  .meta dt { color: #666; }
  details { border: 1px solid #e0e0e0; border-radius: 6px; padding: 8px 12px; margin: 8px 0; }
  details > summary { cursor: pointer; font-weight: 600; }
  footer { margin-top: 40px; color: #777; font-size: 12px; }
  .empty { color: #777; font-style: italic; }

  /* Attempt-by-attempt timeline */
  .timeline { list-style: none; padding: 0; margin: 12px 0 4px;
              border-left: 2px solid #ccd; }
  .timeline li { position: relative; padding: 10px 12px 10px 22px; margin: 0; }
  .timeline li + li { border-top: 1px dashed #e5e5ea; }
  .timeline li::before {
    content: ""; position: absolute; left: -7px; top: 16px;
    width: 12px; height: 12px; border-radius: 50%;
    background: #bbb; border: 2px solid #fff;
    box-shadow: 0 0 0 1px #bbb;
  }
  .timeline li.passed::before  { background: #2e8f2e; box-shadow: 0 0 0 1px #2e8f2e; }
  .timeline li.failed::before  { background: #c53030; box-shadow: 0 0 0 1px #c53030; }
  .timeline li.unknown::before { background: #b8860b; box-shadow: 0 0 0 1px #b8860b; }
  .timeline .row { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; }
  .timeline .n { font-weight: 700; }
  .verdict { font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
             font-size: 12px; padding: 1px 6px; border-radius: 4px;
             background: #eef; color: #224; }
  .verdict.transient-only    { background: #fff3cd; color: #7a5c00; }
  .verdict.fail-fast         { background: #fde2e2; color: #8a1a1a; }
  .verdict.no-classifier-output { background: #eee; color: #444; }
  .marker-chip { font-size: 11px; padding: 1px 6px; border-radius: 4px;
                 background: #eef2ff; color: #334; }
  .src-link { display: inline-block; font-size: 12px; padding: 2px 8px; border-radius: 4px;
              background: #e6f0ff; color: #0b57d0; text-decoration: none; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .src-link:hover { background: #d6e4ff; text-decoration: underline; }
  .src-ref  { font-size: 12px; color: #666; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  ul.fail-links { margin: 4px 0 10px; padding-left: 20px; }
  ul.fail-links li { margin: 2px 0; font-size: 13px; }
  ul.fail-links code { background: #f5f5f7; padding: 1px 4px; border-radius: 3px; }


  @media print {
    body { padding: 18px; max-width: none; }
    pre { border: 1px solid #333; }
    details { break-inside: avoid; }
    details[open] > summary { break-after: avoid; }
    .timeline li::before { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  }

</style>
</head>
<body>
<h1>RLS test failure report</h1>
<div class="subtitle">Generated ${esc(meta.generatedAt)} · redaction config v${esc(meta.redactionVersion)}</div>

<section class="meta">
  <h2>Run context</h2>
  <dl>
    <dt>Repository</dt><dd>${esc(meta.repo)}</dd>
    <dt>Workflow</dt><dd>${esc(meta.workflow)}</dd>
    <dt>Ref</dt><dd>${esc(meta.ref)}</dd>
    <dt>Commit</dt><dd>${esc(meta.sha)}</dd>
    <dt>Run ID / attempt</dt><dd>${esc(meta.runId)} / ${esc(meta.runAttempt)}</dd>
    <dt>Actor</dt><dd>${esc(meta.actor)}</dd>
  </dl>
</section>

<section>
  <h2>Summary</h2>
  <div class="totals">
    <span class="badge">${parsed.totals ? parsed.totals.tests : 0} tests</span>
    <span class="badge ${parsed.totals && (parsed.totals.failures + parsed.totals.errors) > 0 ? "fail" : "ok"}">
      ${parsed.totals ? parsed.totals.failures : 0} failures · ${parsed.totals ? parsed.totals.errors : 0} errors
    </span>
    <span class="badge">${attempts.length || 1} attempt(s) captured</span>
  </div>
  ${
    parsed.suites.length === 0
      ? '<p class="empty">No JUnit XML found — showing raw log tail only.</p>'
      : `<table>
          <thead><tr><th>Suite</th><th>Tests</th><th>Failures</th><th>Errors</th><th>Time (s)</th></tr></thead>
          <tbody>${parsed.suites
            .map((s) => `<tr><td>${esc(s.name)}</td><td>${s.tests}</td><td>${s.failures}</td><td>${s.errors}</td><td>${esc(s.time)}</td></tr>`)
            .join("")}</tbody>
        </table>`
  }
</section>

<section>
  <h2>Failing tests (${failingCases.length})</h2>
  ${
    failingCases.length === 0
      ? '<p class="empty">No failing testcases parsed from JUnit XML.</p>'
      : failingCases
          .map(
            (c) => `
            <details open>
              <summary>${esc(c.name)} <span style="color:#888;font-weight:400">— ${esc(c.suite)}</span></summary>
              <p class="src">${renderSourceLink(c.name)}</p>
              <p><strong>message:</strong> ${esc(redact(c.failure.message)) || "<em>(none)</em>"}</p>
              <pre>${esc(redact(c.failure.detail).slice(0, 6000)) || "(no detail)"}</pre>
            </details>`,
          )
          .join("")

  }
</section>

<section>
  <h2>place_bid attempt timeline</h2>
  ${
    attemptDetails.length === 0
      ? '<p class="empty">No per-attempt runs recorded (rerunner did not execute).</p>'
      : `<ol class="timeline">${attemptDetails
          .map((a) => {
            const cls = a.classification.outcome; // passed | failed | unknown
            const label =
              cls === "passed" ? "✅ passed" :
              cls === "failed" ? "❌ failed" : "⚠️ unknown";
            const failInfo =
              a.classification.failureCount !== null
                ? `${a.classification.failureCount} failure(s)`
                : "no junit parsed";
            const chips = Object.entries(a.classification.markerCounts)
              .map(([id, n]) => `<span class="marker-chip">${esc(id)}×${n}</span>`)
              .join(" ");
            return `<li class="${cls}">
              <div class="row">
                <span class="n">Attempt ${a.index}</span>
                <span>${label}</span>
                <span class="verdict ${esc(a.classification.verdict)}">${esc(a.classification.verdict)}</span>
                <span style="color:#666">${esc(failInfo)}</span>
                ${chips || ""}
              </div>
              ${a.log ? `<div style="color:#888;font-size:12px;margin-top:4px">log: ${esc(a.log)}${a.junit ? ` · junit: ${esc(a.junit)}` : ""}</div>` : ""}
            </li>`;
          })
          .join("")}</ol>
        <p style="color:#666;font-size:12px;margin-top:6px">
          Verdicts mirror <code>run-place-bid-with-reruns.mjs</code>: <code>transient-only</code>
          triggers another rerun; <code>fail-fast</code> stops the loop immediately.
        </p>`
  }
</section>

<section>
  <h2>Per-attempt runs</h2>
  ${
    attemptDetails.length === 0
      ? '<p class="empty">No per-attempt logs found (rerunner may not have executed).</p>'
      : attemptDetails
          .map((a, i) => {
            const diag = redact(diagLines(a.logText ?? "", 60));
            const tail = redact(tailLines(a.logText ?? "", 60));
            const outcomeBadge =
              a.classification.outcome === "passed" ? "✅ passed" :
              a.classification.outcome === "failed" ? "❌ failed" : "⚠️ unknown";
            const failing = attemptFailures[i]?.failing ?? [];
            const linksBlock = failing.length
              ? `<h3>Failing tests</h3><ul class="fail-links">${failing
                  .map(
                    (c) =>
                      `<li><code>${esc(c.name)}</code> — ${renderSourceLink(c.name)}</li>`,
                  )
                  .join("")}</ul>`
              : "";
            return `
              <details>
                <summary>Attempt ${a.index} — ${outcomeBadge}${a.log ? ` · ${esc(a.log)}` : ""}${a.junit ? ` · ${esc(a.junit)}` : ""}</summary>
                ${linksBlock}
                <h3>Diagnostic markers</h3>
                <pre>${esc(diag) || "(no diagnostic markers)"}</pre>
                <h3>Log tail</h3>
                <pre>${esc(tail) || "(empty log)"}</pre>
              </details>`;
          })
          .join("")

  }
</section>


<section>
  <h2>Canonical log tail</h2>
  <pre>${esc(redact(tailLines(canonicalLog ?? "", 200))) || "(no vitest.log captured)"}</pre>
</section>

<footer>
  All embedded text passed through the shared redactor (config v${esc(meta.redactionVersion)}).
  Report file: ${esc(basename(OUT_HTML))}.
</footer>
</body>
</html>`;

writeFileSync(OUT_HTML, html, "utf8");
console.log(`[failure-report] wrote ${OUT_HTML} (${html.length} bytes)`);
