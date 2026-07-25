#!/usr/bin/env node
/**
 * Import-graph reachability check.
 *
 * Fails CI if any `.server.ts(x)` module (or other conventionally server-only
 * file) is reachable from a client entrypoint without going through a
 * createServerFn `.handler()` / createIsomorphicFn `.server()` body.
 *
 * Client entrypoints:
 *   - src/router.tsx
 *   - src/start.ts
 *   - every src/routes/**\/*.ts(x) EXCEPT src/routes/api/** (server routes)
 *
 * Server-only modules (never allowed in the client graph via a static or
 * top-level dynamic import):
 *   - **\/*.server.ts(x|js|mjs)
 *   - src/integrations/supabase/client.server.ts
 *   - src/integrations/supabase/auth-middleware.ts
 *   - src/server.ts (SSR entry)
 *
 * The scanner strips `.handler(...)` and `.server(...)` callback bodies
 * before extracting imports — those are removed from the client bundle by
 * the TanStack plugin, so imports inside them don't count.
 *
 * Complements scan-server-only-imports.mjs (which targets the
 * `@tanstack/react-start/server` specifier) and scan-client-bundle.mjs
 * (which verifies the built output).
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC = join(ROOT, "src");
const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

const isServerOnly = (p) =>
  /\.server\.(ts|tsx|js|mjs)$/.test(p) ||
  p.endsWith("/integrations/supabase/client.server.ts") ||
  p.endsWith("/integrations/supabase/auth-middleware.ts") ||
  p === join(SRC, "server.ts");

function resolveImport(spec, fromFile) {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/")
    ? join(SRC, spec.slice(2))
    : resolve(dirname(fromFile), spec);
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of EXTS) if (existsSync(base + ext)) return base + ext;
  for (const ext of EXTS) {
    const idx = join(base, "index" + ext);
    if (existsSync(idx)) return idx;
  }
  return null;
}

/**
 * Strip callback bodies that the TanStack plugin removes from the client
 * bundle: `.handler(...)` on createServerFn chains and `.server(...)` on
 * createIsomorphicFn chains. Simple brace-matcher.
 */
function stripServerOnlyCallbacks(src) {
  let out = "";
  let i = 0;
  const markers = [".handler(", ".server("];
  while (i < src.length) {
    let matched = null;
    for (const m of markers) if (src.startsWith(m, i)) { matched = m; break; }
    if (!matched) { out += src[i++]; continue; }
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
  const dyn = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
  while ((m = dyn.exec(src)) !== null) specs.add(m[1]);
  return [...specs];
}

const violations = [];
const visited = new Set();

// `.functions.ts(x)` modules are transformed by the TanStack Start plugin:
// `.handler()` bodies AND their top-level imports referenced only inside
// handlers are stripped from the client bundle. Top-level imports of
// server-only modules from a `*.functions.ts` are therefore the sanctioned
// bridge and shouldn't count as a client-graph leak. The bundle scanner
// (`scan-client-bundle.mjs`) catches the rare case where a helper leaks
// through by being referenced at module scope.
const isServerFnModule = (p) => /\.functions\.(ts|tsx)$/.test(p);

// Server routes under `src/routes/api/**` run on the server only. The
// generated `routeTree.gen.ts` imports every route file, but the server-route
// modules are not shipped to browsers.
const isServerRouteFile = (p) => p.startsWith(join(SRC, "routes", "api") + "/");

function walk(file, chain) {
  if (visited.has(file)) return;
  visited.add(file);
  if (isServerOnly(file)) return;
  if (isServerRouteFile(file)) return;
  if (!EXTS.includes(extname(file))) return;

  let src;
  try { src = readFileSync(file, "utf8"); } catch { return; }
  const cleaned = stripServerOnlyCallbacks(src);
  const specs = extractImports(cleaned);
  const importerIsServerFn = isServerFnModule(file);

  for (const spec of specs) {
    const resolved = resolveImport(spec, file);
    if (!resolved || !resolved.startsWith(SRC)) continue;

    if (isServerOnly(resolved)) {
      if (!importerIsServerFn) {
        violations.push({
          importer: file,
          target: resolved,
          spec,
          chain: [...chain, file],
        });
      }
      // Either way, don't descend into the server-only module.
      continue;
    }
    // Don't descend into `.functions.ts` modules: the TanStack plugin
    // controls what leaks from them, top-level imports referenced only
    // inside handler bodies are stripped, and the bundle scanner catches
    // anything that actually reaches the client output.
    if (importerIsServerFn) continue;
    walk(resolved, [...chain, file]);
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

const rel = (p) => relative(ROOT, p);

if (violations.length) {
  console.error(`\n❌ Server-only modules reachable from client entrypoints:\n`);
  // Group by target for readability
  const byTarget = new Map();
  for (const v of violations) {
    if (!byTarget.has(v.target)) byTarget.set(v.target, []);
    byTarget.get(v.target).push(v);
  }
  for (const [target, vs] of byTarget) {
    console.error(`  ${rel(target)}`);
    for (const v of vs) {
      console.error(`    imported as "${v.spec}"`);
      console.error(`    from: ${rel(v.importer)}`);
      const trace = v.chain.slice(-3).map((f) => "      ← " + rel(f));
      if (trace.length) console.error(trace.join("\n"));
    }
    console.error("");
  }
  console.error(
    `Fix: move the top-level import inside a createServerFn .handler() body\n` +
    `(use "await import(...)"), or expose the helper via a createServerFn\n` +
    `RPC that the client calls instead of importing the .server module directly.\n`,
  );
  process.exit(1);
}

console.log(
  `✓ No server-only modules reachable from client entrypoints ` +
  `(${entries.length} entries, ${visited.size} modules walked).`,
);
