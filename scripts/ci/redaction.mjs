/**
 * Loads the versioned redaction config and returns a `redact(input)` fn.
 *
 * The config lives at scripts/ci/redaction-config.json (schema alongside).
 * Bump `version` in that file for any change; scripts may log it so CI
 * failures make the active ruleset obvious.
 *
 * Consumers pass the process env; literal-secret env vars listed under
 * `literalEnvVars` are stripped verbatim (raw + URL-encoded).
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = resolve(HERE, "redaction-config.json");

export function loadRedactionConfig(path = DEFAULT_CONFIG_PATH) {
  if (!existsSync(path)) {
    throw new Error(`[redaction] config not found: ${path}`);
  }
  const raw = readFileSync(path, "utf8");
  const cfg = JSON.parse(raw);
  if (typeof cfg.version !== "number" || !Array.isArray(cfg.patterns)) {
    throw new Error(`[redaction] invalid config at ${path}`);
  }
  const compiled = cfg.patterns.map((p) => {
    try {
      return {
        id: p.id,
        regex: new RegExp(p.regex, p.flags ?? ""),
        replacement: p.replacement ?? "<redacted>",
      };
    } catch (err) {
      throw new Error(
        `[redaction] failed to compile pattern "${p.id}": ${err?.message ?? err}`,
      );
    }
  });
  return {
    version: cfg.version,
    literalEnvVars: Array.isArray(cfg.literalEnvVars) ? cfg.literalEnvVars : [],
    patterns: compiled,
  };
}

export function createRedactor(cfg = loadRedactionConfig(), env = process.env) {
  const literals = cfg.literalEnvVars
    .map((name) => env[name])
    .filter((v) => typeof v === "string" && v.length > 0);

  return function redact(input) {
    if (input == null) return "";
    let out = String(input);
    // 1. Literal secrets (raw + URL-encoded) — do first so later patterns
    //    don't lose their anchor context.
    for (const secret of literals) {
      for (const v of new Set([secret, encodeURIComponent(secret)])) {
        if (v) out = out.split(v).join("<redacted:secret>");
      }
    }
    // 2. Config-driven regex patterns, in declaration order.
    for (const p of cfg.patterns) {
      out = out.replace(p.regex, p.replacement);
    }
    return out;
  };
}

/**
 * Non-mutating analysis used by --dry-run reporters. Returns per-rule hit
 * counts and byte deltas for `input`, applying literals then patterns in the
 * same order as `createRedactor` so numbers reflect real redaction output.
 *
 * Literals are grouped by env-var name (not by value) so counts stay useful
 * without revealing secrets in reports.
 */
export function analyzeRedactions(input, cfg = loadRedactionConfig(), env = process.env) {
  const literalEntries = cfg.literalEnvVars
    .map((name) => ({ name, value: env[name] }))
    .filter((e) => typeof e.value === "string" && e.value.length > 0);

  const source = input == null ? "" : String(input);
  let working = source;
  const bytesBefore = Buffer.byteLength(source, "utf8");

  const literals = [];
  for (const { name, value } of literalEntries) {
    let hits = 0;
    for (const v of new Set([value, encodeURIComponent(value)])) {
      if (!v) continue;
      const parts = working.split(v);
      hits += parts.length - 1;
      working = parts.join("<redacted:secret>");
    }
    literals.push({ envVar: name, hits });
  }

  const patterns = [];
  for (const p of cfg.patterns) {
    // Reset stateful regexes (g/y flag) so counts are deterministic.
    const re = p.regex.global || p.regex.sticky
      ? new RegExp(p.regex.source, p.regex.flags)
      : p.regex;
    const matches = working.match(re);
    const hits = matches ? matches.length : 0;
    working = working.replace(p.regex, p.replacement);
    patterns.push({ id: p.id, hits });
  }

  const bytesAfter = Buffer.byteLength(working, "utf8");
  return {
    bytesBefore,
    bytesAfter,
    bytesRemoved: bytesBefore - bytesAfter,
    literals,
    patterns,
    totalHits:
      literals.reduce((n, l) => n + l.hits, 0) +
      patterns.reduce((n, p) => n + p.hits, 0),
  };
}

