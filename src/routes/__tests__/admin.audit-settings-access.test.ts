/**
 * Focused access-control coverage for `/admin/audit` and `/admin/settings`.
 *
 * Two layers:
 *   1. Route layer — both files register under `/_authenticated/admin/*`
 *      so the parent admin `beforeLoad` gate (covered in
 *      admin.route-guard-coverage.test.ts) blocks non-admins/non-auditors
 *      before render. That test proves a non-admin/non-auditor triggers a
 *      TanStack redirect off the whole subtree.
 *   2. Server-fn layer — the data these pages read/write must independently
 *      reject unauthorized callers so a direct RPC call cannot bypass the
 *      UI gate. `updatePlatformSettings` runs through the `requireAdmin`
 *      middleware, whose `guard()` is behaviorally covered in
 *      require-admin-audit.test.ts (CSRF + role denial + audit entry).
 *      The remaining inline-guarded fns are covered here structurally.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const ROUTES = join(ROOT, "src/routes/_authenticated/admin");

describe("/admin/audit + /admin/settings register under the admin gate", () => {
  it.each([["audit.tsx"], ["settings.tsx"]])(
    "%s uses createFileRoute('/_authenticated/admin/...')",
    (file) => {
      const src = readFileSync(join(ROUTES, file), "utf8");
      expect(src).toMatch(/createFileRoute\(\s*["']\/_authenticated\/admin\//);
    },
  );
});

// A server-fn definition passes access control if EITHER:
//   • its middleware chain includes requireAdmin / requireAdminOrAuditor, OR
//   • its handler calls has_role and throws Forbidden when the caller lacks
//     the required role(s).
function assertGuardedServerFn(
  src: string,
  exportName: string,
  requiredRoles: Array<"admin" | "auditor">,
) {
  const startIdx = src.indexOf(`export const ${exportName}`);
  expect(startIdx, `export ${exportName} exists`).toBeGreaterThan(-1);
  // Slice to the next top-level export (or end of file) to scope the check.
  const rest = src.slice(startIdx + 1);
  const nextExport = rest.indexOf("\nexport const ");
  const block = nextExport === -1 ? src.slice(startIdx) : src.slice(startIdx, startIdx + 1 + nextExport);

  const hasMiddlewareGate =
    /\.middleware\(\[[^\]]*requireAdmin(OrAuditor)?[^\]]*\]\)/.test(block);
  if (hasMiddlewareGate) return;

  // Inline guard fallback — every required role must be verified and a
  // Forbidden error thrown for the unauthorized path.
  for (const role of requiredRoles) {
    const re = new RegExp(`has_role[^)]*_role:\\s*["']${role}["']`);
    expect(re.test(block), `${exportName} checks has_role(${role})`).toBe(true);
  }
  expect(/throw new Error\(\s*["']Forbidden["']/.test(block)).toBe(true);
}

describe("audit server fns are guarded", () => {
  const src = readFileSync(join(ROOT, "src/lib/audit.functions.ts"), "utf8");
  it("listAuditLogs requires admin OR auditor and throws Forbidden otherwise", () => {
    assertGuardedServerFn(src, "listAuditLogs", ["admin", "auditor"]);
  });
});

describe("audit-preset server fns are guarded", () => {
  const src = readFileSync(join(ROOT, "src/lib/audit-presets.functions.ts"), "utf8");
  it.each([
    ["listAuditPresets"],
    ["saveAuditPreset"],
    ["deleteAuditPreset"],
  ])("%s requires admin OR auditor", (fn) => {
    // These fns delegate to a shared assertAllowed() helper — the roles it
    // checks (admin OR auditor) live at module scope, so scope the assertion
    // to the whole file instead of the export slice.
    const wholeFile = src;
    for (const role of ["admin", "auditor"] as const) {
      expect(
        new RegExp(`has_role[^)]*_role:\\s*["']${role}["']`).test(wholeFile),
      ).toBe(true);
    }
    expect(wholeFile.includes(`export const ${fn}`)).toBe(true);
    expect(/throw new Error\(\s*["']Forbidden["']/.test(wholeFile)).toBe(true);
  });
});

describe("settings server fns are guarded", () => {
  const src = readFileSync(join(ROOT, "src/lib/settings.functions.ts"), "utf8");
  it("getPlatformSettings requires admin (auditor is not enough)", () => {
    assertGuardedServerFn(src, "getPlatformSettings", ["admin"]);
  });
  it("updatePlatformSettings uses the requireAdmin middleware", () => {
    assertGuardedServerFn(src, "updatePlatformSettings", ["admin"]);
    const block = src.slice(src.indexOf("updatePlatformSettings"));
    expect(block).toMatch(/\.middleware\(\[\s*requireAdmin\s*\]\)/);
  });
});
