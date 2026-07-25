#!/usr/bin/env node
/**
 * Scans src/ for server-only TanStack Start imports that would be pulled
 * into the client bundle. Traces the import graph starting from client
 * entrypoints (routes + router) and fails if any reachable module imports
 * a forbidden server-only specifier.
 *
 * Forbidden specifiers (client bundle):
 *   - @tanstack/react-start/server
 *   - @tanstack/react-start/server-entry
 *
 * Server-only modules are excluded from the client graph by convention:
 *   - **\/*.server.ts(x)
 *   - src/integrations/supabase/client.server.ts
 *   - src/integrations/supabase/auth-middleware.ts
 *   - src/server.ts (SSR entry, not shipped to browser)
 *
 * The scanner also skips the .handler() body of createServerFn chains and
 * the .server() branch of createIsomorphicFn — both are stripped from the
 * client bundle by the TanStack plugin.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC = join(ROOT, "src");

const FORBIDDEN = [
  "@tanstack/react-start/server",
  "@tanstack/react-start/server-entry",
];

const SERVER_ONLY_FILE = (p) =>
  /\.server\.(ts|tsx|js|mjs)$/.test(p) ||
  p.endsWith("/integrations/supabase/client.server.ts") ||
  p.endsWith("/integrations/supabase/auth-middleware.ts") ||
  p.endsWith("/server.ts");

const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

function resolveImport(spec, fromFile) {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/")
    ? join(SRC, spec.slice(2))
    : resolve(dirname(fromFile), spec);
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of EXTS) {
    if (existsSync(base + ext)) return base + ext;
  }
  for (const ext of EXTS) {
    const idx = join(base, "index" + ext);
    if (existsSync(idx)) return idx;
  }
  return null;
}

/**
 * Strip `.handler(async (...) => { ... })` bodies from createServerFn chains
 * and `.server(() => { ... })` bodies from createIsomorphicFn chains so their
 * contents don't count toward the client graph. Cheap brace-matcher — good
 * enough for our source style (no regex literals with unbalanced braces).
 */
function stripServerOnlyCallbacks(src) {
  let out = "";
  let i = 0;
  const markers = [".handler(", ".server("];
  while (i < src.length) {
    let matched = null;
    for (const m of markers) {
      if (src.startsWith(m, i)) {
        matched = m;
        break;
      }
    }
    if (!matched) {
      out += src[i++];
      continue;
    }
    // Copy the marker, then skip the balanced (...) that follows.
    out += matched;
    i += matched.length;
    let depth = 1;
    let inStr = null;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (inStr) {
        if (c === "\\") { i += 2; continue; }
        if (c === inStr) inStr = null;
      } else {
        if (c === '"' || c === "'" || c === "`") inStr = c;
        else if (c === "(") depth++;
        else if (c === ")") depth--;
      }
      i++;
    }
    out += ")";
  }
  return out;
}

function extractImports(src) {
  const specs = new Set();
  const re = /(?:import\s[^'"]*from\s*|import\s*|export\s[^'"]*from\s*|require\s*\(\s*)["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(src)) !== null) specs.add(m[1]);
  // Dynamic imports
  const dyn = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
  while ((m = dyn.exec(src)) !== null) specs.add(m[1]);
  return [...specs];
}

const violations = [];
const visited = new Set();

function walk(file, chain) {
  if (visited.has(file)) return;
  visited.add(file);
  if (SERVER_ONLY_FILE(file)) return;
  if (!EXTS.includes(extname(file))) return;

  let src;
  try { src = readFileSync(file, "utf8"); } catch { return; }
  const cleaned = stripServerOnlyCallbacks(src);
  const specs = extractImports(cleaned);

  // `.functions.ts` modules are transformed by the TanStack plugin —
  // handler bodies are stripped from the client bundle and server-only
  // imports used only inside them are removed. Skip forbidden-import
  // detection here but keep walking their non-handler imports.
  const isServerFnModule = /\.functions\.(ts|tsx)$/.test(file);

  for (const spec of specs) {
    if (!isServerFnModule && FORBIDDEN.includes(spec)) {
      violations.push({ spec, file, chain: [...chain, file] });
    }

    const resolved = resolveImport(spec, file);
    if (resolved && resolved.startsWith(SRC)) {
      walk(resolved, [...chain, file]);
    }
  }
}

function findEntrypoints() {
  const entries = [join(SRC, "router.tsx"), join(SRC, "start.ts")];
  const routesDir = join(SRC, "routes");
  const walkDir = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const s = statSync(p);
      if (s.isDirectory()) walkDir(p);
      else if (/\.(ts|tsx)$/.test(name) && !name.includes(".test.") && !p.includes("__tests__")) {
        // Skip server routes (api/) — those are not shipped to the browser.
        if (p.includes("/routes/api/")) continue;
        entries.push(p);
      }
    }
  };
  if (existsSync(routesDir)) walkDir(routesDir);
  return entries.filter((f) => existsSync(f));
}

const entries = findEntrypoints();
for (const e of entries) walk(e, []);

if (violations.length) {
  console.error(`\n❌ Server-only imports reachable from client bundle:\n`);
  for (const v of violations) {
    console.error(`  ${v.spec}`);
    console.error(`    in: ${v.file.replace(ROOT + "/", "")}`);
    const trace = v.chain.slice(-4).map((f) => "      ← " + f.replace(ROOT + "/", ""));
    console.error(trace.join("\n"));
    console.error("");
  }
  console.error(`Fix: move the offending code into a *.server.ts module, or wrap it in createServerFn/createServerOnlyFn/createIsomorphicFn.\n`);
  process.exit(1);
}

console.log(`✓ No server-only TanStack Start imports found in ${visited.size} client-reachable modules.`);
