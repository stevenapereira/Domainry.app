#!/usr/bin/env node
/**
 * Validates scripts/ci/redaction-config.json against redaction-config.schema.json.
 *
 * Fails the CI job (exit 1) with a GitHub `::error::` line when:
 *   - either file is missing or unparseable
 *   - the config violates the schema (unknown fields, bad types, bad patterns)
 *   - any pattern's `regex` + `flags` is not a valid JavaScript RegExp
 *   - pattern IDs are not unique
 *
 * Emits `::notice::` on success so it's visible in the workflow log.
 *
 * No external deps: a small draft-07 subset covering everything our schema uses
 * (type, required, additionalProperties, properties, items, minimum, minLength,
 * pattern, enum, integer/string/array/object).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(HERE, "redaction-config.json");
const SCHEMA_PATH = resolve(HERE, "redaction-config.schema.json");

const errors = [];
const err = (msg) => errors.push(msg);

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    err(`${label} at ${path} could not be read/parsed: ${e.message}`);
    return null;
  }
}

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

function validate(node, schema, path) {
  if (schema.type) {
    const t = typeOf(node);
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok = allowed.some((a) => (a === "number" ? t === "integer" || t === "number" : t === a));
    if (!ok) {
      err(`${path}: expected ${allowed.join("|")}, got ${t}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.includes(node)) {
    err(`${path}: value ${JSON.stringify(node)} not in enum ${JSON.stringify(schema.enum)}`);
  }
  if (typeof node === "string") {
    if (schema.minLength != null && node.length < schema.minLength) {
      err(`${path}: string shorter than minLength ${schema.minLength}`);
    }
    if (schema.pattern) {
      const re = new RegExp(schema.pattern);
      if (!re.test(node)) err(`${path}: string ${JSON.stringify(node)} does not match pattern ${schema.pattern}`);
    }
  }
  if (typeof node === "number" && schema.minimum != null && node < schema.minimum) {
    err(`${path}: value ${node} < minimum ${schema.minimum}`);
  }
  if (Array.isArray(node) && schema.items) {
    node.forEach((item, i) => validate(item, schema.items, `${path}[${i}]`));
  }
  if (node && typeof node === "object" && !Array.isArray(node)) {
    if (Array.isArray(schema.required)) {
      for (const k of schema.required) {
        if (!(k in node)) err(`${path}: missing required property "${k}"`);
      }
    }
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(node)) {
      if (props[k]) {
        validate(v, props[k], `${path}.${k}`);
      } else if (schema.additionalProperties === false) {
        err(`${path}: unknown property "${k}"`);
      }
    }
  }
}

const schema = readJson(SCHEMA_PATH, "Schema");
const config = readJson(CONFIG_PATH, "Config");

if (schema && config) {
  validate(config, schema, "$");

  // Semantic checks the schema alone cannot enforce.
  const seen = new Set();
  for (const p of config.patterns ?? []) {
    if (!p || typeof p !== "object") continue;
    if (p.id) {
      if (seen.has(p.id)) err(`patterns: duplicate id "${p.id}"`);
      seen.add(p.id);
    }
    if (typeof p.regex === "string") {
      try {
        new RegExp(p.regex, p.flags ?? "");
      } catch (e) {
        err(`patterns[id=${p.id ?? "?"}]: invalid RegExp — ${e.message}`);
      }
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) {
    // Escape newlines per GitHub workflow-command spec so multi-line
    // messages render as a single annotation line.
    console.log(`::error file=scripts/ci/redaction-config.json::${e.replace(/\r?\n/g, "%0A")}`);
  }
  console.error(`\nredaction-config validation failed with ${errors.length} error(s).`);
  process.exit(1);
}

console.log(
  `::notice::redaction-config.json validated OK — ${config.patterns.length} pattern(s), version ${config.version}.`,
);
