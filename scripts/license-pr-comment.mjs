#!/usr/bin/env node
// Renders a concise license compliance PR comment body from the outputs of
// scripts/license-report.mjs. Includes:
//   - hidden marker for update-in-place
//   - totals table
//   - full disallowed list (fails the check)
//   - collapsed review/unknown lists (bounded for readability)
//   - links back to the run for full artifacts
// Prints to stdout so the workflow can pipe it to a file.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const REPORT_PATH = process.env.REPORT_PATH || "license-report/report.json";
const MARKER = "<!-- lovable-license-compliance -->";
const MAX_ROWS = Number(process.env.MAX_ROWS || 25);

const {
  GITHUB_SERVER_URL = "https://github.com",
  GITHUB_REPOSITORY = "",
  GITHUB_RUN_ID = "",
  GITHUB_SHA = "",
} = process.env;

const runUrl =
  GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : "";
const shortSha = GITHUB_SHA ? GITHUB_SHA.slice(0, 7) : "";

const lines = [MARKER, "", "## 📜 License compliance"];

if (!existsSync(resolve(REPORT_PATH))) {
  lines.push(
    "",
    "> ⚠️ No `license-report/report.json` was produced. The report step likely",
    "> failed before writing outputs — check the workflow logs.",
    "",
  );
  if (runUrl) lines.push(`[View workflow run →](${runUrl})`);
  process.stdout.write(lines.join("\n") + "\n");
  process.exit(0);
}

const report = JSON.parse(readFileSync(resolve(REPORT_PATH), "utf8"));
const { totals = {}, components = [] } = report;
const disallowed = components.filter((c) => c.status === "disallowed");
const review = components.filter((c) => c.status === "review");
const unknown = components.filter((c) => c.status === "unknown");

const status =
  disallowed.length > 0
    ? "❌ **FAIL** — disallowed licenses detected"
    : review.length > 0 || unknown.length > 0
      ? "⚠️ **PASS with review items**"
      : "✅ **PASS** — all licenses allowed";

lines.push("", status, "");
if (shortSha) lines.push(`Commit: \`${shortSha}\``);
lines.push("");
lines.push("| Status | Count |");
lines.push("| --- | ---: |");
lines.push(`| ❌ Disallowed | ${totals.disallowed ?? disallowed.length} |`);
lines.push(`| ⚠️ Review (weak copyleft) | ${totals.review ?? review.length} |`);
lines.push(`| ❓ Unknown | ${totals.unknown ?? unknown.length} |`);
lines.push(`| ✅ Allowed | ${totals.allowed ?? 0} |`);
lines.push(`| **Total** | **${totals.components ?? components.length}** |`);
lines.push("");

function renderList(title, rows, { collapsed = false } = {}) {
  if (!rows.length) return;
  const shown = rows.slice(0, MAX_ROWS);
  const overflow = rows.length - shown.length;
  const body = [];
  body.push("| Package | Version | License |");
  body.push("| --- | --- | --- |");
  for (const r of shown) {
    body.push(`| \`${r.name}\` | ${r.version || "—"} | ${(r.licenses || []).join(", ") || "—"} |`);
  }
  if (overflow > 0) {
    body.push("");
    body.push(`_…and ${overflow} more. See the \`license-report\` artifact for the full list._`);
  }
  if (collapsed) {
    lines.push(`<details><summary>${title} (${rows.length})</summary>`, "", ...body, "", "</details>", "");
  } else {
    lines.push(`### ${title} (${rows.length})`, "", ...body, "");
  }
}

renderList("Disallowed", disallowed);
renderList("Review", review, { collapsed: true });
renderList("Unknown", unknown, { collapsed: true });

if (runUrl) {
  lines.push("");
  lines.push(
    `[Workflow run →](${runUrl}) · Full artifacts: \`license-report/\`, \`sbom-cyclonedx-*\`, \`sbom-diff-*\``,
  );
}

process.stdout.write(lines.join("\n") + "\n");
