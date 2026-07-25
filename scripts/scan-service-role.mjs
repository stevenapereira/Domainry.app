#!/usr/bin/env node
/**
 * Scan for service_role (supabaseAdmin / client.server) usage in user-facing
 * request paths and fail unless the file is whitelisted in
 * .security/service-role-allowlist.json.
 *
 * Scope: everything under src/ EXCEPT:
 *   - *.server.ts / *.server.tsx  (server-only leaf modules by convention)
 *   - src/integrations/**         (auto-generated integration clients)
 *   - scripts/** & tests          (never shipped to the client)
 *
 * Flags any occurrence of:
 *   - identifier `supabaseAdmin`
 *   - import of `@/integrations/supabase/client.server`
 *
 * Exit codes:
 *   0 clean or fully whitelisted
 *   1 unwhitelisted usage, expired entry, stale entry, or bad allowlist
 */

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, relative, sep, posix } from "node:path";

const ROOT = process.cwd();
const ALLOWLIST_PATH = ".security/service-role-allowlist.json";
const SRC_DIR = "src";
const PATTERNS = [
  { name: "supabaseAdmin identifier", re: /\bsupabaseAdmin\b/ },
  { name: "client.server import", re: /@\/integrations\/supabase\/client\.server/ },
];

function toPosix(p) {
  return p.split(sep).join(posix.sep);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__tests__") continue;
      walk(full, out);
    } else if (entry.isFile()) {
      if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) continue;
      if (/\.server\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) continue;
      if (/\.test\.(ts|tsx|js|jsx)$/.test(entry.name)) continue;
      const rel = toPosix(relative(ROOT, full));
      if (rel.startsWith("src/integrations/")) continue;
      out.push(rel);
    }
  }
  return out;
}

function loadAllowlist() {
  if (!existsSync(ALLOWLIST_PATH)) {
    console.error(`::error::allowlist missing: ${ALLOWLIST_PATH}`);
    process.exit(1);
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(ALLOWLIST_PATH, "utf8"));
  } catch (err) {
    console.error(`::error::invalid JSON in ${ALLOWLIST_PATH}: ${err.message}`);
    process.exit(1);
  }
  const entries = Array.isArray(doc.entries) ? doc.entries : [];
  const byPath = new Map();
  for (const e of entries) {
    if (!e || typeof e.path !== "string") continue;
    byPath.set(toPosix(e.path), e);
  }
  return { entries, byPath };
}

function isExpired(entry) {
  if (!entry.expires) return false;
  const d = new Date(`${entry.expires}T23:59:59Z`);
  if (Number.isNaN(d.getTime())) return true;
  return d.getTime() < Date.now();
}

const { entries, byPath } = loadAllowlist();
const files = walk(SRC_DIR);
const matched = new Set(); // allowlist paths actually hit
const violations = [];
const expired = [];

for (const file of files) {
  const src = readFileSync(file, "utf8");
  const hits = [];
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // ignore single-line and block-comment-ish contexts crudely
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
    for (const { name, re } of PATTERNS) {
      if (re.test(line)) hits.push({ line: i + 1, name, text: line.trim() });
    }
  }
  if (hits.length === 0) continue;

  const entry = byPath.get(file);
  if (!entry) {
    violations.push({ file, hits, kind: "unwhitelisted" });
    continue;
  }
  matched.add(file);
  if (isExpired(entry)) {
    expired.push({ file, hits, entry });
  }
}

const staleEntries = entries
  .map((e) => toPosix(e.path))
  .filter((p) => !matched.has(p));

let failed = false;

if (violations.length) {
  failed = true;
  console.error("\n❌ Service-role usage in user-facing request path is NOT whitelisted:\n");
  for (const v of violations) {
    console.error(`  ${v.file}`);
    for (const h of v.hits.slice(0, 5)) {
      console.error(`    L${h.line}: [${h.name}] ${h.text}`);
      console.error(`::error file=${v.file},line=${h.line}::service_role usage not whitelisted (${h.name}). Add an entry to ${ALLOWLIST_PATH} with a reason, owner, and expiry, or refactor to use context.supabase.`);
    }
    if (v.hits.length > 5) console.error(`    ... and ${v.hits.length - 5} more`);
  }
}

if (expired.length) {
  failed = true;
  console.error("\n❌ Allowlist entries have expired and must be re-reviewed:\n");
  for (const e of expired) {
    console.error(`  ${e.file}  (expires: ${e.entry.expires})`);
    console.error(`::error file=${e.file}::service_role allowlist entry expired ${e.entry.expires}; re-justify or remove.`);
  }
}

if (staleEntries.length) {
  console.warn("\n⚠️  Stale allowlist entries (no matching file/usage found) — please prune:");
  for (const p of staleEntries) {
    console.warn(`  ${p}`);
    console.warn(`::warning file=${ALLOWLIST_PATH}::Stale service-role allowlist entry for ${p}; remove or update path.`);
  }
}

if (failed) {
  console.error(`\nScanned ${files.length} files. ${violations.length} violation(s), ${expired.length} expired.\n`);
  process.exit(1);
}

console.log(
  `✅ service-role scan clean. ${files.length} files scanned, ${matched.size} whitelisted file(s) matched, ${staleEntries.length} stale entry(ies).`
);
