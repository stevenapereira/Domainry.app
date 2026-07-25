#!/usr/bin/env node
/**
 * Post-deploy scan: fetch every route from sitemap.xml plus a curated fallback
 * list, then fail if any served HTML contains a forbidden token. Runs in CI
 * after a deploy and can be executed locally with:
 *
 *   node scripts/scan-published-html.mjs https://domainry.app
 *
 * Dry-run mode lists the routes that would be scanned without fetching any
 * of them and always exits 0, so it's safe for local pre-flighting:
 *
 *   node scripts/scan-published-html.mjs --dry-run
 *   node scripts/scan-published-html.mjs https://domainry.app --dry-run
 *   SCAN_DRY_RUN=1 node scripts/scan-published-html.mjs
 *
 * Forbidden tokens and extra/skip routes are configured in
 * `scripts/scan-published-html.config.json` — edit that file (no code
 * changes required) to add or remove tokens.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const rawArgs = process.argv.slice(2);
const DRY_RUN =
  rawArgs.includes("--dry-run") ||
  rawArgs.includes("-n") ||
  /^(1|true|yes)$/i.test(process.env.SCAN_DRY_RUN || "");

function flagValue(name) {
  const eq = rawArgs.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = rawArgs.indexOf(name);
  if (i !== -1 && rawArgs[i + 1] && !rawArgs[i + 1].startsWith("-")) return rawArgs[i + 1];
  return null;
}

const ENV_NAME = flagValue("--env") || process.env.SCAN_ENV || null;
const positional = rawArgs.filter((a, i) => {
  if (a.startsWith("-")) return false;
  const prev = rawArgs[i - 1];
  return !(prev === "--env"); // consumed as flag value
});
const CLI_BASE = positional[0] || process.env.SCAN_BASE_URL || null;
const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.SCAN_CONFIG_PATH || join(__dirname, "scan-published-html.config.json");

const FALLBACK_ROUTES = [
  "/", "/browse", "/drops", "/auctions", "/advertise", "/pricing",
  "/blog", "/auth", "/dashboard", "/terms", "/privacy", "/cookies",
  "/acceptable-use", "/refunds", "/sitemap.xml", "/robots.txt",
];


function loadConfig() {
  let raw;
  try {
    raw = readFileSync(CONFIG_PATH, "utf8");
  } catch (err) {
    console.error(`[scan] fatal: cannot read config at ${CONFIG_PATH}: ${err.message}`);
    process.exit(2);
  }
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (err) {
    console.error(`[scan] fatal: config is not valid JSON: ${err.message}`);
    process.exit(2);
  }

  // Resolve environment overlay (if any) BEFORE token validation so env-only
  // tokens/routes are honoured.
  let envName = ENV_NAME;
  if (!envName && cfg.defaultEnvironment) envName = cfg.defaultEnvironment;
  let envMeta = { name: null, baseUrl: null };
  if (envName) {
    const envs = cfg.environments || {};
    const env = envs[envName];
    if (!env) {
      const known = Object.keys(envs).join(", ") || "(none defined)";
      console.error(`[scan] fatal: unknown environment "${envName}". Known: ${known}`);
      process.exit(2);
    }
    envMeta = { name: envName, baseUrl: typeof env.baseUrl === "string" ? env.baseUrl : null };
    // tokens: replace when env.tokens is set, else base; then addTokens appends; removeTokenIds filters.
    const baseTokens = Array.isArray(env.tokens) ? env.tokens : (cfg.tokens || []);
    const added = Array.isArray(env.addTokens) ? env.addTokens : [];
    const remove = new Set(Array.isArray(env.removeTokenIds) ? env.removeTokenIds : []);
    cfg.tokens = [...baseTokens, ...added].filter((t) => t && !remove.has(t.id));
    // extraRoutes / skipRoutes: append semantics
    cfg.extraRoutes = [...(cfg.extraRoutes || []), ...(Array.isArray(env.extraRoutes) ? env.extraRoutes : [])];
    cfg.skipRoutes = [...(cfg.skipRoutes || []), ...(Array.isArray(env.skipRoutes) ? env.skipRoutes : [])];
  }

  if (!cfg || !Array.isArray(cfg.tokens) || cfg.tokens.length === 0) {
    console.error(`[scan] fatal: config must define a non-empty "tokens" array (after env "${envMeta.name || "-"}" overlay)`);
    process.exit(2);
  }

  const tokens = cfg.tokens.map((t, i) => {
    if (!t || typeof t.id !== "string" || !t.id) {
      console.error(`[scan] fatal: tokens[${i}] missing "id"`);
      process.exit(2);
    }
    const caseInsensitive = t.caseInsensitive !== false;
    const kinds = ["value", "fragments", "pattern"].filter((k) => t[k] != null);
    if (kinds.length !== 1) {
      console.error(`[scan] fatal: tokens[${i}] (${t.id}) must set exactly one of value|fragments|pattern`);
      process.exit(2);
    }
    if (typeof t.value === "string" && t.value.length > 0) {
      const needle = t.value;
      return { id: t.id, kind: "literal", needle, caseInsensitive, compare: caseInsensitive ? needle.toLowerCase() : needle };
    }
    if (Array.isArray(t.fragments)) {
      if (t.fragments.length < 2 || !t.fragments.every((f) => typeof f === "string" && f.length > 0)) {
        console.error(`[scan] fatal: tokens[${i}] (${t.id}) fragments must be >= 2 non-empty strings`);
        process.exit(2);
      }
      const needle = t.fragments.join("");
      return { id: t.id, kind: "literal", needle, caseInsensitive, compare: caseInsensitive ? needle.toLowerCase() : needle };
    }
    // pattern
    if (typeof t.pattern !== "string" || !t.pattern) {
      console.error(`[scan] fatal: tokens[${i}] (${t.id}) pattern must be a non-empty string`);
      process.exit(2);
    }
    const flagSet = new Set((t.patternFlags || "").split(""));
    flagSet.add("g");
    if (caseInsensitive) flagSet.add("i");
    let regex;
    try {
      regex = new RegExp(t.pattern, [...flagSet].join(""));
    } catch (err) {
      console.error(`[scan] fatal: tokens[${i}] (${t.id}) invalid regex: ${err.message}`);
      process.exit(2);
    }
    return { id: t.id, kind: "regex", regex, caseInsensitive, source: t.pattern };
  });

  const extraRoutes = Array.isArray(cfg.extraRoutes) ? cfg.extraRoutes.filter((r) => typeof r === "string" && r.startsWith("/")) : [];
  const skipRoutes = new Set(Array.isArray(cfg.skipRoutes) ? cfg.skipRoutes.filter((r) => typeof r === "string" && r.startsWith("/")) : []);
  return { tokens, extraRoutes, skipRoutes, envMeta };
}


function redact(id) {
  return id.length <= 2 ? "*".repeat(id.length) : `${id[0]}${"*".repeat(id.length - 2)}${id[id.length - 1]}`;
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "domainry-html-scan/1.0", accept: "text/html,application/xml,*/*" },
    redirect: "follow",
  });
  const body = await res.text();
  return { status: res.status, body, contentType: res.headers.get("content-type") || "" };
}

async function discoverRoutes(extraRoutes, skipRoutes, base) {
  const routes = new Set([...FALLBACK_ROUTES, ...extraRoutes]);
  const sources = { fallback: FALLBACK_ROUTES.length, extra: extraRoutes.length, sitemap: 0, sitemapError: null };
  try {
    const { body } = await fetchText(`${base}/sitemap.xml`);
    const matches = body.match(/<loc>([^<]+)<\/loc>/g) || [];
    for (const m of matches) {
      const url = m.replace(/<\/?loc>/g, "").trim();
      try {
        const u = new URL(url);
        if (`${u.protocol}//${u.host}` === base) {
          const path = u.pathname + (u.search || "");
          if (!routes.has(path)) sources.sitemap++;
          routes.add(path);
        }
      } catch { /* skip malformed */ }
    }
  } catch (err) {
    sources.sitemapError = err.message;
    console.warn(`[scan] sitemap fetch failed: ${err.message}`);
  }
  const final = [...routes].filter((r) => !skipRoutes.has(r)).sort();
  return { routes: final, sources };
}



async function scan() {
  const { tokens, extraRoutes, skipRoutes, envMeta } = loadConfig();
  // Precedence for BASE: CLI/env arg > env overlay baseUrl > default.
  const resolvedBase = (CLI_BASE || envMeta.baseUrl || "https://domainry.app").replace(/\/$/, "");
  // Make BASE available to discoverRoutes without a signature change.
  globalThis.__SCAN_BASE = resolvedBase;
  console.log(`[scan] base=${resolvedBase} env=${envMeta.name || "-"} tokens=${tokens.map((t) => `${t.id}(${redact(t.id)})`).join(",")}${DRY_RUN ? " mode=DRY-RUN" : ""}`);
  const { routes, sources } = await discoverRoutes(extraRoutes, skipRoutes, resolvedBase);
  console.log(`[scan] routes=${routes.length} (fallback=${sources.fallback}, extra=${sources.extra}, sitemap=+${sources.sitemap}${sources.sitemapError ? `, sitemap-error="${sources.sitemapError}"` : ""}, skipped=${skipRoutes.size})`);


  if (DRY_RUN) {
    console.log(`\n[scan] dry-run — routes that would be fetched:`);
    for (const path of routes) console.log(`  · ${resolvedBase}${path}`);
    console.log(`\n[scan] dry-run complete — no requests made, exit 0.`);
    return;
  }

  const failures = [];
  for (const path of routes) {
    const url = `${resolvedBase}${path}`;
    try {
      const { status, body, contentType } = await fetchText(url);
      if (status >= 400) {
        console.log(`  ${status} ${path} (skipped)`);
        continue;
      }
      const haystack = body;
      const hits = [];
      for (const t of tokens) {
        let idx = -1;
        let matchLen = 0;
        let matchText = "";
        if (t.kind === "literal") {
          const cmp = t.caseInsensitive ? haystack.toLowerCase() : haystack;
          idx = cmp.indexOf(t.compare);
          if (idx !== -1) { matchLen = t.needle.length; matchText = t.needle; }
        } else {
          t.regex.lastIndex = 0;
          const m = t.regex.exec(haystack);
          if (m) { idx = m.index; matchLen = m[0].length; matchText = m[0]; }
        }
        if (idx !== -1) {
          const start = Math.max(0, idx - 60);
          const end = Math.min(haystack.length, idx + matchLen + 60);
          const redactor = t.kind === "regex"
            ? new RegExp(t.regex.source, t.regex.flags)
            : new RegExp(matchText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), t.caseInsensitive ? "gi" : "g");
          const snippet = haystack.slice(start, end).replace(redactor, "<REDACTED>").replace(/\s+/g, " ");
          hits.push({ id: t.id, kind: t.kind, snippet });
        }
      }

      if (hits.length) {
        failures.push({ path, contentType, hits });
        console.log(`  FAIL ${status} ${path} — ${hits.map((h) => h.id).join(", ")}`);
      } else {
        console.log(`  ok   ${status} ${path}`);
      }
    } catch (err) {
      console.log(`  ERR  ${path} — ${err.message}`);
    }
  }
  if (failures.length) {
    console.error(`\n[scan] ${failures.length} route(s) contain forbidden token(s):`);
    for (const f of failures) {
      console.error(`  - ${f.path} (${f.contentType})`);
      for (const h of f.hits) {
        console.error(`      [${h.id}] …${h.snippet}…`);
      }
    }
    process.exit(1);
  }
  console.log(`\n[scan] clean — no forbidden tokens found across ${routes.length} routes.`);
}


scan().catch((err) => {
  console.error(`[scan] fatal: ${err.stack || err.message}`);
  process.exit(2);
});
