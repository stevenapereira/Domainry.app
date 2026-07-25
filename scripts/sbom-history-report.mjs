#!/usr/bin/env node
/**
 * Fetch aggregated SBOM history from /api/public/sbom-history and render a
 * browsable, self-contained HTML report (single file, no runtime deps) plus
 * a machine-readable JSON copy. CI uploads both as artifacts so the change
 * timeline for every component is inspectable per commit.
 *
 * Env:
 *   SBOM_HISTORY_URL     — full https URL to /api/public/sbom-history
 *   SBOM_INGEST_SECRET   — shared HMAC secret (same one used by ingest)
 *   OUT_DIR              — output directory (default: sbom-history)
 */

import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const URL_ = process.env.SBOM_HISTORY_URL;
const SECRET = process.env.SBOM_INGEST_SECRET;
const OUT_DIR = process.env.OUT_DIR ?? "sbom-history";

if (!URL_ || !SECRET) {
  console.error("SBOM_HISTORY_URL and SBOM_INGEST_SECRET are required");
  process.exit(1);
}

const ts = String(Math.floor(Date.now() / 1000));
const sig = createHmac("sha256", SECRET).update(`history:${ts}`).digest("hex");

const res = await fetch(`${URL_}?limit=500`, {
  headers: {
    "x-sbom-timestamp": ts,
    "x-sbom-signature": `sha256=${sig}`,
  },
});

if (!res.ok) {
  console.error(`History endpoint failed [${res.status}]: ${await res.text()}`);
  process.exit(1);
}

const data = await res.json();
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(resolve(OUT_DIR, "history.json"), JSON.stringify(data, null, 2));

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function short(sha) {
  return String(sha ?? "").slice(0, 7);
}
function fmt(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : d.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

const components = data.components ?? [];
const snapshots = data.snapshots ?? [];

const componentRows = components
  .map((c) => {
    const first = c.events[0];
    const last = c.events[c.events.length - 1];
    const changes = c.events.length - 1;
    const timeline = c.events
      .map(
        (e) => `
      <li class="ev ev-${e.change}">
        <span class="badge">${e.change === "first_seen" ? "first seen" : "changed"}</span>
        <code class="ver">${esc(e.version || "—")}</code>
        <span class="when">${esc(fmt(e.created_at))}</span>
        <a href="#snap-${esc(e.commit_sha)}" class="commit">${esc(short(e.commit_sha))}</a>
        ${e.ref ? `<span class="ref">${esc(e.ref)}</span>` : ""}
        ${e.workflow_run_url ? `<a class="run" href="${esc(e.workflow_run_url)}" target="_blank" rel="noreferrer">run</a>` : ""}
      </li>`,
      )
      .join("");
    return `
    <details class="comp" data-name="${esc(c.name)}" data-changes="${changes}">
      <summary>
        <span class="name">${esc(c.name)}</span>
        <span class="meta">
          <span>first <code>${esc(first?.version || "—")}</code> @ ${esc(fmt(first?.created_at))}</span>
          <span>latest <code>${esc(last?.version || "—")}</code></span>
          <span class="chg">${changes} change${changes === 1 ? "" : "s"}</span>
        </span>
      </summary>
      <ol class="timeline">${timeline}</ol>
    </details>`;
  })
  .join("");

const snapshotRows = [...snapshots]
  .reverse()
  .map(
    (s) => `
    <tr id="snap-${esc(s.commit_sha)}">
      <td><code>${esc(short(s.commit_sha))}</code></td>
      <td>${esc(s.ref ?? "")}</td>
      <td>${esc(s.actor ?? "")}</td>
      <td>${esc(s.event_name ?? "")}</td>
      <td>${s.component_count}</td>
      <td>${esc(fmt(s.created_at))}</td>
      <td>${s.workflow_run_url ? `<a href="${esc(s.workflow_run_url)}" target="_blank" rel="noreferrer">run</a>` : ""}</td>
    </tr>`,
  )
  .join("");

const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>SBOM History Report</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 2rem; max-width: 1200px; margin-inline: auto; }
  h1 { margin: 0 0 .5rem; }
  .summary { display: flex; gap: 1.5rem; flex-wrap: wrap; margin-bottom: 1.5rem; opacity: .8; }
  input[type="search"] { width: 100%; padding: .6rem .8rem; font-size: 1rem; border: 1px solid #8884; border-radius: 8px; margin-bottom: 1rem; }
  .toolbar { display: flex; gap: 1rem; align-items: center; margin-bottom: 1rem; flex-wrap: wrap; }
  details.comp { border: 1px solid #8883; border-radius: 8px; padding: .6rem .9rem; margin-bottom: .5rem; }
  details.comp[open] { background: #8881; }
  details.comp summary { cursor: pointer; display: flex; justify-content: space-between; gap: 1rem; align-items: baseline; flex-wrap: wrap; }
  .name { font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .meta { display: flex; gap: 1rem; opacity: .8; flex-wrap: wrap; font-size: .9em; }
  .chg { background: #f5a; color: #fff; padding: 0 .5em; border-radius: 999px; font-size: .8em; }
  .comp[data-changes="0"] .chg { background: #8886; }
  ol.timeline { list-style: none; padding: 0; margin: .8rem 0 0; border-left: 2px solid #8884; padding-left: 1rem; }
  li.ev { display: flex; gap: .6rem; align-items: baseline; margin: .35rem 0; flex-wrap: wrap; }
  .badge { font-size: .7em; text-transform: uppercase; letter-spacing: .05em; padding: 0 .4em; border-radius: 4px; }
  .ev-first_seen .badge { background: #4a8; color: #fff; }
  .ev-version_changed .badge { background: #48f; color: #fff; }
  code.ver { font-family: ui-monospace, monospace; background: #8882; padding: 0 .3em; border-radius: 3px; }
  .when { opacity: .7; font-size: .9em; }
  .commit, .run { font-family: ui-monospace, monospace; font-size: .9em; }
  .ref { font-size: .8em; opacity: .6; }
  table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
  th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #8883; font-size: .9em; }
  th { position: sticky; top: 0; background: Canvas; }
  #snapshots { margin-top: 3rem; }
  .hidden { display: none !important; }
</style>

<h1>SBOM History Report</h1>
<div class="summary">
  <span>Generated <strong>${esc(fmt(data.generated_at))}</strong></span>
  <span><strong>${data.component_count}</strong> components tracked</span>
  <span>across <strong>${data.snapshot_count}</strong> commit snapshots</span>
</div>

<div class="toolbar">
  <input id="q" type="search" placeholder="Filter components by name…" autofocus>
  <label><input type="checkbox" id="only-changed"> only components with changes</label>
</div>

<section id="components">
  ${componentRows || "<p><em>No SBOM snapshots ingested yet.</em></p>"}
</section>

<section id="snapshots">
  <h2>Snapshots</h2>
  <table>
    <thead><tr><th>Commit</th><th>Ref</th><th>Actor</th><th>Event</th><th>Components</th><th>When</th><th>Run</th></tr></thead>
    <tbody>${snapshotRows}</tbody>
  </table>
</section>

<script>
  const q = document.getElementById('q');
  const onlyChanged = document.getElementById('only-changed');
  const comps = [...document.querySelectorAll('details.comp')];
  function apply() {
    const term = q.value.trim().toLowerCase();
    const changedOnly = onlyChanged.checked;
    for (const c of comps) {
      const name = c.dataset.name.toLowerCase();
      const changed = Number(c.dataset.changes) > 0;
      const hide = (term && !name.includes(term)) || (changedOnly && !changed);
      c.classList.toggle('hidden', hide);
    }
  }
  q.addEventListener('input', apply);
  onlyChanged.addEventListener('change', apply);
</script>
`;

writeFileSync(resolve(OUT_DIR, "index.html"), html);
console.log(
  `Wrote ${OUT_DIR}/index.html (${components.length} components, ${snapshots.length} snapshots)`,
);
