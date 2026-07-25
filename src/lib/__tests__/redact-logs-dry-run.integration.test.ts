/**
 * Integration tests for scripts/ci/redact-logs.mjs in --dry-run mode.
 *
 * Guarantees:
 *  - --dry-run never mutates any input file (bytes + mtime unchanged).
 *  - Per-pattern and per-literal hit counts are reported accurately.
 *  - Summary line reports correct totals across multiple files.
 *  - Missing files are tolerated (script never throws, exit 0).
 *  - Clean files produce a "clean" line and zero hits.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = resolve(process.cwd(), "scripts/ci/redact-logs.mjs");

function runDryRun(files: string[], env: Record<string, string> = {}) {
  const res = spawnSync("node", [SCRIPT, "--dry-run", ...files], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

describe("redact-logs.mjs --dry-run (integration)", () => {
  let dir: string;
  let dirtyFile: string;
  let cleanFile: string;
  let literalFile: string;
  let dirtyBefore: string;
  let cleanBefore: string;
  let literalBefore: string;
  let dirtyMtime: number;
  let cleanMtime: number;
  let literalMtime: number;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "redact-dry-"));
    dirtyFile = join(dir, "dirty.log");
    cleanFile = join(dir, "clean.log");
    literalFile = join(dir, "literals.log");

    // Multi-hit content that exercises several patterns.
    //  - 2x supabase-sb-key
    //  - 1x jwt
    //  - 1x auth-headers (Authorization: ...)
    //  - 1x bearer-token
    //  - 1x json-credential-fields (access_token)
    //  - 2x email
    dirtyBefore = [
      "key1=sb_publishable_ABCDEFGHIJ1234567890",
      "key2=sb_secret_ZYXWVUTSRQPONMLKJIHGFED",
      "token=eyJhbGciOi.eyJzdWIiOi.SflKxwRJSMe",
      "Authorization: Bearer abc.def.ghi",
      'body={"access_token":"tok-xyz","other":"ok"}',
      "contact alice@example.com and bob@example.co.uk",
      "",
    ].join("\n");
    writeFileSync(dirtyFile, dirtyBefore, "utf8");

    cleanBefore = "nothing sensitive here — just plain text lines\nline two\n";
    writeFileSync(cleanFile, cleanBefore, "utf8");

    // Only matches via literalEnvVars.
    literalBefore = "value=SECRET-LITERAL-VALUE and again SECRET-LITERAL-VALUE END\n";
    writeFileSync(literalFile, literalBefore, "utf8");

    dirtyMtime = statSync(dirtyFile).mtimeMs;
    cleanMtime = statSync(cleanFile).mtimeMs;
    literalMtime = statSync(literalFile).mtimeMs;
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("never modifies any file (bytes + mtime unchanged) and exits 0", () => {
    const { status, stdout } = runDryRun([dirtyFile, cleanFile, literalFile, join(dir, "missing.log")], {
      REDACT_SUPABASE_PUBLISHABLE_KEY: "SECRET-LITERAL-VALUE",
    });
    expect(status).toBe(0);
    expect(readFileSync(dirtyFile, "utf8")).toBe(dirtyBefore);
    expect(readFileSync(cleanFile, "utf8")).toBe(cleanBefore);
    expect(readFileSync(literalFile, "utf8")).toBe(literalBefore);
    expect(statSync(dirtyFile).mtimeMs).toBe(dirtyMtime);
    expect(statSync(cleanFile).mtimeMs).toBe(cleanMtime);
    expect(statSync(literalFile).mtimeMs).toBe(literalMtime);
    expect(stdout).toContain("(dry-run)");
    expect(stdout).toContain("skip missing:");
  });

  it("reports accurate per-pattern hit counts for the dirty file", () => {
    const { stdout } = runDryRun([dirtyFile]);
    // Only parse the per-file breakdown (before "per-rule totals:"), so
    // aggregated repeats don't inflate counts.
    const perFile = stdout.split("per-rule totals:")[0];
    const patternHits = new Map<string, number>();
    for (const m of perFile.matchAll(/- pattern\[([^\]]+)\]:\s*(\d+)/g)) {
      patternHits.set(m[1], Number(m[2]));
    }
    expect(patternHits.get("supabase-sb-key")).toBe(2);
    expect(patternHits.get("jwt")).toBe(1);
    expect(patternHits.get("auth-headers")).toBe(1);
    // bearer-token is intentionally consumed by the earlier auth-headers
    // pattern (declaration order in redaction-config.json), so it must
    // NOT appear in per-file output.
    expect(patternHits.has("bearer-token")).toBe(false);
    expect(patternHits.get("json-credential-fields")).toBe(1);
    expect(patternHits.get("email")).toBe(2);
  });

  it("reports per-literal hits when the env var is set", () => {
    const { stdout } = runDryRun([literalFile], {
      REDACT_SUPABASE_PUBLISHABLE_KEY: "SECRET-LITERAL-VALUE",
    });
    const m = stdout.match(/- literal\[REDACT_SUPABASE_PUBLISHABLE_KEY\]:\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(2);
  });

  it("reports clean files as clean with zero hits and no per-rule lines", () => {
    const { stdout } = runDryRun([cleanFile]);
    expect(stdout).toMatch(/clean\.log: clean \(\d+ bytes, no redactions\)/);
    expect(stdout).not.toMatch(/- pattern\[/);
    expect(stdout).not.toMatch(/- literal\[/);
    expect(stdout).toContain("0 total hit(s)");
  });

  it("summary line aggregates totals across multiple files and emits ::notice::", () => {
    const { stdout } = runDryRun([dirtyFile, cleanFile]);
    const summary = stdout.match(
      /dry-run summary: scanned (\d+) file\(s\), (\d+) total hit\(s\), would remove (\d+) of (\d+) byte\(s\)/,
    );
    expect(summary).not.toBeNull();
    const [, scanned, totalHits, bytesRemoved, bytesBefore] = summary!;
    expect(Number(scanned)).toBe(2);
    // 2 sb-keys + 1 jwt + 1 auth-headers + 1 json-cred + 2 emails = 7.
    // (bearer-token is subsumed by the earlier auth-headers pattern.)
    expect(Number(totalHits)).toBe(7);
    expect(Number(bytesBefore)).toBe(
      Buffer.byteLength(dirtyBefore, "utf8") + Buffer.byteLength(cleanBefore, "utf8"),
    );
    expect(Number(bytesRemoved)).toBeGreaterThan(0);
    expect(Number(bytesRemoved)).toBeLessThan(Number(bytesBefore));

    const notice = stdout.match(
      /::notice::redact-logs dry-run — (\d+) redaction hit\(s\) across (\d+) file\(s\); no files modified\./,
    );
    expect(notice).not.toBeNull();
    expect(Number(notice![1])).toBe(Number(totalHits));
    expect(Number(notice![2])).toBe(Number(scanned));
  });

  it("tolerates only-missing input and exits 0 without touching disk", () => {
    const { status, stdout } = runDryRun([join(dir, "does-not-exist.log")]);
    expect(status).toBe(0);
    expect(stdout).toContain("skip missing:");
    expect(stdout).toContain("scanned 0 file(s), 0 total hit(s)");
  });
});
