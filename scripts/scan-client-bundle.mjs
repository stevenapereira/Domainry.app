#!/usr/bin/env node
/**
 * Post-build verification: scans the emitted client bundle (dist/client/)
 * for server-only markers that must never ship to browsers.
 *
 * Complements scripts/scan-server-only-imports.mjs — that walks the source
 * import graph, this checks what the bundler ACTUALLY produced (catches
 * dynamic imports, obfuscated specifiers, and .server.* chunks pulled in
 * transitively).
 *
 * Fails the process (exit 1) on any of:
 *   - A chunk filename matching `*.server-*.js` under dist/client/assets/
 *     (indicates a .server.ts(x) module was bundled for the browser).
 *   - String literal `@tanstack/react-start/server` or `/server-entry`
 *     appearing in any dist/client/**\/*.js file, INCLUDING split forms
 *     like `.join('/').replace(...)` that attempt to defeat static analysis.
 *   - The string `SUPABASE_SERVICE_ROLE_KEY` in any client chunk.
 *
 * Usage:
 *   bun run build && node scripts/scan-client-bundle.mjs
 *
 * Assumes `bun run build` has already produced dist/client/. Exits 2 if the
 * directory is missing so CI fails loudly instead of silently passing.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
// Nitro emits the browser assets to .output/public; older vite-only builds
// used dist/client.
const CANDIDATE_DIRS = [join(ROOT, ".output", "public"), join(ROOT, "dist", "client")];
const CLIENT_DIR = CANDIDATE_DIRS.find((d) => existsSync(d));

if (!CLIENT_DIR) {
  console.error(
    `[scan-client-bundle] no client output found (.output/public or dist/client). Run \`bun run build\` first.`,
  );
  process.exit(2);
}

const CLIENT_REL = CLIENT_DIR.slice(ROOT.length + 1);

/** Recursively collect .js files under dir. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (s.isFile() && p.endsWith(".js")) out.push(p);
  }
  return out;
}

const files = walk(CLIENT_DIR);
const violations = [];

// Rule 1: server chunk filenames leaked into client output.
const SERVER_CHUNK = /\.server-[A-Za-z0-9_-]+\.js$/;
for (const f of files) {
  if (SERVER_CHUNK.test(basename(f))) {
    violations.push({
      rule: "server-chunk-in-client-bundle",
      file: f.slice(ROOT.length + 1),
      detail:
        "A *.server.ts(x) module was bundled into dist/client/. Some client-reachable code imports it (statically or dynamically). Move the caller behind createServerFn or a *.server-only boundary.",
    });
  }
}

// Rule 2 & 3: forbidden string markers inside client chunks.
// Strip string quotes so obfuscated forms like `['react-start','server'].join('/')`
// are still catchable via a normalized scan.
const FORBIDDEN_LITERALS = [
  "@tanstack/react-start/server-entry",
  "@tanstack/react-start/server",
  "SUPABASE_SERVICE_ROLE_KEY",
];

// Also catch obfuscated forms: any chunk that contains BOTH the tokens
// `react-start` and `server` within 200 chars is suspicious (real client
// code never references these — only server-only modules do).
function scanObfuscated(text) {
  const hits = [];
  const re = /react-start/g;
  let m;
  while ((m = re.exec(text))) {
    const window = text.slice(m.index, m.index + 200);
    if (window.includes("server")) hits.push(m.index);
  }
  return hits;
}

for (const f of files) {
  const text = readFileSync(f, "utf8");
  const rel = f.slice(ROOT.length + 1);

  for (const literal of FORBIDDEN_LITERALS) {
    if (text.includes(literal)) {
      violations.push({
        rule: "forbidden-literal-in-client-bundle",
        file: rel,
        detail: `contains literal \`${literal}\``,
      });
    }
  }

  const obf = scanObfuscated(text);
  if (obf.length > 0) {
    // De-dupe with the literal match above.
    const alreadyReported = text.includes("@tanstack/react-start/server");
    if (!alreadyReported) {
      violations.push({
        rule: "obfuscated-server-import-in-client-bundle",
        file: rel,
        detail: `\`react-start\` and \`server\` appear together (${obf.length} site${obf.length === 1 ? "" : "s"}) — likely a split/obfuscated server-only import.`,
      });
    }
  }
}

if (violations.length === 0) {
  console.log(
    `[scan-client-bundle] OK — scanned ${files.length} client chunk${files.length === 1 ? "" : "s"} under ${CLIENT_REL}/, no server-only markers found.`,
  );
  process.exit(0);
}

console.error(
  `[scan-client-bundle] FAIL — ${violations.length} violation${violations.length === 1 ? "" : "s"} in ${CLIENT_REL}/:`,
);
for (const v of violations) {
  console.error(`  • [${v.rule}] ${v.file}`);
  console.error(`      ${v.detail}`);
}
console.error(
  `\nFix: identify the client-reachable module that imports the offending server code and move the call behind a createServerFn boundary, or dynamically-import it only from an event/handler that runs on the server.`,
);
process.exit(1);
