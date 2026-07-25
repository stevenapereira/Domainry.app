#!/usr/bin/env node
/**
 * Reruns the live place_bid regression test up to N extra times when the
 * only failures look transient (network/5xx/timeouts, per the classifier
 * baked into place-bid-rls.regression.test.ts). Fails immediately on any
 * non-transient failure so real regressions still block the build.
 *
 * Env:
 *   PLACE_BID_TEST_FILE   default: src/lib/__tests__/place-bid-rls.regression.test.ts
 *   PLACE_BID_MAX_RERUNS  default: 2   (extra attempts; total = MAX+1)
 *   PLACE_BID_RERUN_DELAY default: 5   (seconds between attempts, doubled each rerun)
 *   ARTIFACTS_DIR         default: artifacts
 *
 * Writes per-attempt logs to $ARTIFACTS_DIR/place-bid-attempt-N.log and
 * copies the last attempt's log + junit to the canonical
 * $ARTIFACTS_DIR/vitest.log / vitest-junit.xml so downstream redaction,
 * annotation, and upload steps keep working unchanged.
 *
 * Exit code mirrors the LAST attempt: 0 on eventual success, non-zero if
 * every attempt failed (or a non-transient failure was detected early).
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";

const TEST_FILE = process.env.PLACE_BID_TEST_FILE ??
  "src/lib/__tests__/place-bid-rls.regression.test.ts";
const MAX_RERUNS = Math.max(0, parseInt(process.env.PLACE_BID_MAX_RERUNS ?? "2", 10));
const BASE_DELAY = Math.max(0, parseInt(process.env.PLACE_BID_RERUN_DELAY ?? "5", 10));
const ARTIFACTS = resolve(process.env.ARTIFACTS_DIR ?? "artifacts");
mkdirSync(ARTIFACTS, { recursive: true });

// Markers emitted by classifyAttempt() / withRetries() in the regression file.
// A run is considered "transient-only" when EVERY failure block includes a
// `[classify decision=retry ...]` marker AND none include `decision=fail-fast`.
const RETRY_DECISION = /\[classify decision=retry\b/;
const FAILFAST_DECISION = /\[classify decision=fail-fast\b/;
// If the process crashed before any test ran (env missing, install broken)
// there won't be classifier markers at all — treat that as non-transient.
const ANY_CLASSIFIER = /\[classify decision=/;

function log(line) {
  process.stdout.write(`[place-bid-rerun] ${line}\n`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function runVitest(attemptIdx) {
  const junitPath = `${ARTIFACTS}/place-bid-attempt-${attemptIdx}-junit.xml`;
  const logPath = `${ARTIFACTS}/place-bid-attempt-${attemptIdx}.log`;
  return new Promise((resolveRun) => {
    const chunks = [];
    const child = spawn(
      "bun",
      [
        "run", "test", "--",
        TEST_FILE,
        "--reporter=default",
        "--reporter=junit",
        `--outputFile=${junitPath}`,
      ],
      {
        env: { ...process.env, SUPABASE_TRACE: "1", DEBUG: "supabase:*,postgrest:*" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const capture = (buf) => {
      chunks.push(buf);
      process.stdout.write(buf);
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.on("close", (code) => {
      const text = Buffer.concat(chunks).toString("utf8");
      writeFileSync(logPath, text, "utf8");
      resolveRun({ code: code ?? 1, logPath, junitPath, text });
    });
  });
}

function isTransientOnly(text) {
  // Only make a "transient" call if the classifier actually spoke.
  if (!ANY_CLASSIFIER.test(text)) return false;
  if (FAILFAST_DECISION.test(text)) return false;
  return RETRY_DECISION.test(text);
}

async function main() {
  const totalAttempts = MAX_RERUNS + 1;
  let last = null;
  const attempts = []; // { n, code, outcome, classification }
  let stopReason = "";

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    log(`attempt ${attempt}/${totalAttempts} — running ${TEST_FILE}`);
    last = await runVitest(attempt);
    log(`attempt ${attempt} exited with code ${last.code}`);

    const classification = !ANY_CLASSIFIER.test(last.text)
      ? "no-classifier-output"
      : FAILFAST_DECISION.test(last.text)
        ? "fail-fast"
        : RETRY_DECISION.test(last.text)
          ? "retry"
          : "unclassified";

    attempts.push({
      n: attempt,
      code: last.code,
      outcome: last.code === 0 ? "passed" : "failed",
      classification: last.code === 0 ? "n/a" : classification,
    });

    if (last.code === 0) {
      if (attempt > 1) log(`recovered after ${attempt - 1} rerun(s)`);
      stopReason = attempt === 1 ? "passed on first attempt" : `passed after ${attempt - 1} rerun(s)`;
      break;
    }

    const transientOnly = isTransientOnly(last.text);
    if (!transientOnly) {
      log("non-transient failure detected (or classifier silent) — not retrying");
      stopReason = classification === "fail-fast"
        ? "fail-fast failure — no reruns"
        : "non-transient failure (classifier silent) — no reruns";
      break;
    }

    if (attempt === totalAttempts) {
      log(`exhausted ${totalAttempts} attempts on transient failures — giving up`);
      stopReason = `exhausted ${totalAttempts} attempts on transient failures`;
      break;
    }

    const delayMs = BASE_DELAY * 1000 * Math.pow(2, attempt - 1);
    log(`transient-only failures — waiting ${delayMs}ms before rerun`);
    await sleep(delayMs);
  }

  // Publish the last attempt's outputs under the canonical paths so the
  // existing redact / annotate / upload steps consume them unchanged.
  try {
    copyFileSync(last.logPath, `${ARTIFACTS}/vitest.log`);
  } catch (err) {
    log(`could not copy log: ${err?.message ?? err}`);
  }
  try {
    if (existsSync(last.junitPath)) {
      copyFileSync(last.junitPath, `${ARTIFACTS}/vitest-junit.xml`);
    }
  } catch (err) {
    log(`could not copy junit: ${err?.message ?? err}`);
  }

  writeStepSummary({ attempts, totalAttempts, last, stopReason });

  // Emit a small summary line so it shows up in the GH Actions log.
  log(`final exit code: ${last.code}`);
  process.exit(last.code);
}

/**
 * Append a GitHub Actions step summary — a Markdown block that renders on
 * the run's Summary tab. Silently no-ops when GITHUB_STEP_SUMMARY isn't set
 * (local runs) so the script stays portable.
 *
 * Includes deep links per attempt so a maintainer can jump straight from
 * the summary table to the failing artifact / job log without hunting:
 *   - "Artifact" column links to the per-attempt log + junit inside the
 *     uploaded run artifact (rendered as the run's #artifacts anchor plus
 *     the file path so it is discoverable after download).
 *   - A "Run logs" link points at the current run + attempt page.
 * All link fields degrade gracefully when the corresponding env vars are
 * missing (local runs, or a workflow that didn't set them).
 */
function writeStepSummary({ attempts, totalAttempts, last, stopReason }) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const rerunsUsed = Math.max(0, attempts.length - 1);
  const finalStatus = last.code === 0 ? "PASSED" : "FAILED";
  const icon = last.code === 0 ? "✅" : "❌";

  const server = process.env.GITHUB_SERVER_URL || "https://github.com";
  const repo = process.env.GITHUB_REPOSITORY || "";
  const runId = process.env.GITHUB_RUN_ID || "";
  const runAttempt = process.env.GITHUB_RUN_ATTEMPT || "";
  const artifactName = process.env.PLACE_BID_ARTIFACT_NAME || "place-bid-artifacts";

  const runUrl = repo && runId
    ? `${server}/${repo}/actions/runs/${runId}${runAttempt ? `/attempts/${runAttempt}` : ""}`
    : "";
  const artifactsAnchor = runUrl ? `${runUrl}#artifacts` : "";

  // Path shown inside the downloaded artifact zip. Relative to ARTIFACTS_DIR
  // (which is what actions/upload-artifact packages).
  const relLog = (a) => `place-bid-attempt-${a.n}.log`;
  const relJunit = (a) => `place-bid-attempt-${a.n}-junit.xml`;

  const artifactCell = (a) => {
    if (!artifactsAnchor) {
      // Local / unlinked run — still surface the filenames so a human can
      // grep for them in a downloaded artifact.
      return `\`${relLog(a)}\` · \`${relJunit(a)}\``;
    }
    return (
      `[log](${artifactsAnchor} "${artifactName}/${relLog(a)}")` +
      ` · [junit](${artifactsAnchor} "${artifactName}/${relJunit(a)}")`
    );
  };

  const rows = attempts
    .map((a) =>
      `| ${a.n} | ${a.outcome} | ${a.code} | ${a.classification} | ${artifactCell(a)} |`,
    )
    .join("\n");

  const linkLines = [];
  if (runUrl) linkLines.push(`- Run logs: [open run${runAttempt ? ` (attempt ${runAttempt})` : ""}](${runUrl})`);
  if (artifactsAnchor) linkLines.push(`- Artifact bundle: [\`${artifactName}\`](${artifactsAnchor})`);

  const md = [
    `## ${icon} place_bid regression — ${finalStatus}`,
    "",
    `- Attempts made: **${attempts.length} / ${totalAttempts}** (reruns used: **${rerunsUsed} / ${MAX_RERUNS}**)`,
    `- Final exit code: \`${last.code}\``,
    `- Stopped because: ${stopReason || "n/a"}`,
    `- Test file: \`${TEST_FILE}\``,
    ...linkLines,
    "",
    "| Attempt | Outcome | Exit | Classification | Artifact |",
    "| ------: | :------ | ---: | :------------- | :------- |",
    rows,
    "",
    artifactsAnchor
      ? `_Artifact links open the run's Artifacts panel; the tooltip shows the exact file inside \`${artifactName}\` to grep for after download._`
      : "_Set `GITHUB_SERVER_URL`, `GITHUB_REPOSITORY`, and `GITHUB_RUN_ID` (standard in GitHub Actions) to render clickable per-attempt links._",
    "",
  ].join("\n");

  if (summaryPath) {
    try {
      appendFileSync(summaryPath, md + "\n", "utf8");
    } catch (err) {
      log(`could not write step summary: ${err?.message ?? err}`);
    }
  } else {
    // Local invocation — echo so the info isn't lost.
    process.stdout.write(`\n${md}\n`);
  }
}


main().catch((err) => {
  log(`fatal: ${err?.stack ?? err}`);
  process.exit(1);
});
