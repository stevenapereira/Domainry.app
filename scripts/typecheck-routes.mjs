#!/usr/bin/env node
/**
 * Runs the project typecheck and pipes its diagnostics through
 * scripts/filter-route-errors.mjs, failing when the compiler itself fails to
 * run (missing binary, crash). A plain shell pipe would hide that behind the
 * filter's exit code and report a false green.
 */
import { spawn } from "node:child_process";

const tsgo = spawn("tsgo", ["--noEmit", "--pretty", "false"], {
  stdio: ["ignore", "pipe", "inherit"],
  shell: process.platform === "win32",
});
const filter = spawn(process.execPath, ["scripts/filter-route-errors.mjs"], {
  stdio: ["pipe", "inherit", "inherit"],
});
tsgo.stdout.pipe(filter.stdin);

tsgo.on("error", (err) => {
  console.error(`[typecheck:routes] failed to run tsgo: ${err.message}`);
  process.exit(1);
});

let tsgoCode = null;
let filterCode = null;
const finish = () => {
  if (tsgoCode === null || filterCode === null) return;
  // tsgo exits non-zero when there are diagnostics; only a signal/crash
  // (code > 1) means the compiler itself did not run.
  process.exit(tsgoCode > 1 ? tsgoCode : filterCode);
};
tsgo.on("close", (code) => {
  tsgoCode = code ?? 1;
  finish();
});
filter.on("close", (code) => {
  filterCode = code ?? 1;
  finish();
});
