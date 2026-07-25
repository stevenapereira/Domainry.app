/**
 * Automated coverage: every admin route must be protected so that a
 * non-admin visitor is either redirected or shown a safe error — never
 * rendered admin content.
 *
 * Enforced two ways:
 *   1. Static: every file under src/routes/_authenticated/admin/ is
 *      registered under the "/_authenticated/admin" parent path, so the
 *      parent `beforeLoad` gate applies. Any file that opts out of that
 *      path (or the parent itself losing its gate) breaks the guarantee.
 *   2. Runtime: invoking the parent gate as a non-admin throws a
 *      TanStack `redirect(...)` — never resolves to admin content.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ADMIN_DIR = join(process.cwd(), "src/routes/_authenticated/admin");

function listAdminRouteFiles(): string[] {
  return readdirSync(ADMIN_DIR).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
}

describe("admin route guard coverage (static)", () => {
  const files = listAdminRouteFiles();

  it("finds every admin route file", () => {
    expect(files.length).toBeGreaterThan(5);
    expect(files).toContain("route.tsx");
    expect(files).toContain("index.tsx");
  });

  it.each(
    listAdminRouteFiles()
      .filter((f) => f !== "route.tsx")
      .map((f) => [f]),
  )("%s registers under /_authenticated/admin so the parent gate applies", (file) => {
    const src = readFileSync(join(ADMIN_DIR, file), "utf8");
    // Every child must use createFileRoute("/_authenticated/admin/...") so
    // the parent layout's beforeLoad admin gate is inherited.
    expect(src).toMatch(/createFileRoute\(\s*["']\/_authenticated\/admin\//);
  });

  it("parent admin layout enforces admin access and redirects non-admins", () => {
    const src = readFileSync(join(ADMIN_DIR, "route.tsx"), "utf8");
    expect(src).toMatch(/createFileRoute\(\s*["']\/_authenticated\/admin["']\s*\)/);
    expect(src).toMatch(/beforeLoad/);
    expect(src).toMatch(/checkIsAdmin/);
    expect(src).toMatch(/canAccessAdmin/);
    expect(src).toMatch(/throw\s+redirect/);
    expect(src).toMatch(/errorComponent/);
  });

  it("parent _authenticated layout redirects unauthenticated users to /auth", () => {
    const src = readFileSync(
      join(process.cwd(), "src/routes/_authenticated/route.tsx"),
      "utf8",
    );
    expect(src).toMatch(/beforeLoad/);
    expect(src).toMatch(/throw\s+redirect/);
    expect(src).toMatch(/["']\/auth["']/);
  });
});

describe("admin route guard (runtime)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("non-admin, non-auditor triggers a redirect from the admin parent beforeLoad", async () => {
    vi.doMock("@/lib/admin.functions", () => ({
      checkIsAdmin: vi.fn(async () => ({
        isAdmin: false,
        isAuditor: false,
        canAccessAdmin: false,
      })),
    }));
    // Stub heavy admin banner imports so the route module loads in jsdom.
    vi.doMock("@/components/admin/NewsFailuresBanner", () => ({
      NewsFailuresBanner: () => null,
    }));
    vi.doMock("@/components/admin/AffiliateIdsWarning", () => ({
      AffiliateIdsWarning: () => null,
    }));
    vi.doMock("@/components/admin/AffiliateIdsNavBadge", () => ({
      AffiliateIdsNavBadge: () => null,
    }));

    const { Route } = await import("@/routes/_authenticated/admin/route");
    const beforeLoad = (Route.options as { beforeLoad?: (ctx: unknown) => Promise<unknown> })
      .beforeLoad!;

    // TanStack redirect() throws a Response with options.to set to the target path.
    const thrown = await beforeLoad({}).then(
      () => {
        throw new Error("expected beforeLoad to throw a redirect");
      },
      (err: unknown) => err,
    );
    const opts = (thrown as { options?: { to?: string; statusCode?: number } }).options;
    expect(opts?.to).toMatch(/^\//);
    expect(opts?.to).not.toMatch(/^\/admin/);
    expect(opts?.statusCode).toBeGreaterThanOrEqual(300);
  });

  it("auditor is allowed through the admin parent beforeLoad", async () => {
    vi.doMock("@/lib/admin.functions", () => ({
      checkIsAdmin: vi.fn(async () => ({
        isAdmin: false,
        isAuditor: true,
        canAccessAdmin: true,
      })),
    }));
    vi.doMock("@/components/admin/NewsFailuresBanner", () => ({
      NewsFailuresBanner: () => null,
    }));
    vi.doMock("@/components/admin/AffiliateIdsWarning", () => ({
      AffiliateIdsWarning: () => null,
    }));
    vi.doMock("@/components/admin/AffiliateIdsNavBadge", () => ({
      AffiliateIdsNavBadge: () => null,
    }));

    const { Route } = await import("@/routes/_authenticated/admin/route");
    const beforeLoad = (Route.options as { beforeLoad?: (ctx: unknown) => Promise<unknown> })
      .beforeLoad!;

    const result = (await beforeLoad({})) as { access: { canAccessAdmin: boolean } };
    expect(result.access.canAccessAdmin).toBe(true);
  });
});
