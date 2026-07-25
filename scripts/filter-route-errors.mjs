#!/usr/bin/env node
/**
 * Reads TypeScript compiler output from stdin and fails (exit 1) if any
 * diagnostic line touches a route file under src/routes/. Used by the
 * "Route typecheck" CI gate so a PR that breaks a route (missing import,
 * bad createFileRoute path, undefined component, etc.) can't merge.
 *
 * Non-route errors are still surfaced but do not, on their own, fail this
 * gate — the general `typecheck` job covers those. Both jobs run in CI.
 */
import { createInterface } from "node:readline";

const ROUTE_RE = /(^|[\s(])src[\\/]routes[\\/][^\s():]+\.(tsx?|jsx?)/;

let routeErrors = 0;
let totalErrors = 0;
const routeLines = [];

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  process.stdout.write(line + "\n");
  // tsgo/tsc error line shape: "path/to/file.ts(12,34): error TS1234: ..."
  if (/\): error TS\d+:/.test(line)) {
    totalErrors++;
    if (ROUTE_RE.test(line)) {
      routeErrors++;
      routeLines.push(line);
    }
  }
});

rl.on("close", () => {
  console.log("");
  console.log(`Route typecheck summary: ${routeErrors} route error(s), ${totalErrors} total error(s).`);
  if (routeErrors > 0) {
    console.log("");
    console.log("Route files with TypeScript errors:");
    for (const l of routeLines) console.log("  " + l);
    process.exit(1);
  }
  process.exit(0);
});
