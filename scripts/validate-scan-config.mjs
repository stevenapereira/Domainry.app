#!/usr/bin/env node
/**
 * Preflight: validates scripts/scan-published-html.config.json against its
 * JSON Schema. Exits non-zero (and prints readable errors) on any violation
 * so the scan never runs against a malformed config.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";

const here = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(here, "scan-published-html.config.json");
const schemaPath = resolve(here, "scan-published-html.config.schema.json");

function loadJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    console.error(`✗ Failed to read/parse ${label} at ${path}`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}

const schema = loadJson(schemaPath, "schema");
const config = loadJson(configPath, "config");

const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
addFormats(ajv);

const validate = ajv.compile(schema);
if (!validate(config)) {
  console.error("✗ scan-published-html.config.json failed schema validation:");
  for (const err of validate.errors ?? []) {
    const where = err.instancePath || "(root)";
    console.error(`  • ${where} ${err.message}${err.params ? ` — ${JSON.stringify(err.params)}` : ""}`);
  }
  process.exit(1);
}

console.log("✓ scan-published-html.config.json is valid against its schema");
