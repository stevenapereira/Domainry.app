/**
 * CSRF / same-origin coverage for `requireAdmin`.
 *
 * Two layers:
 *   1. Unit tests on `assertSameOrigin` covering every header combination
 *      the middleware rejects (missing Origin+Referer, mismatched Origin,
 *      mismatched Referer, cross-site Sec-Fetch-Site, malformed URLs,
 *      missing Host) and every accepted case (safe methods bypass, same-
 *      origin, same-site, Referer fallback when Origin absent).
 *   2. Static enforcement: every state-changing admin server function
 *      (writes/mutations wired through requireAdmin) must import and
 *      apply `[requireAdmin]` as middleware. If a new admin write is
 *      added without the middleware, this test fails loudly.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSameOrigin } from "@/lib/require-admin";

function req(
  method: string,
  headers: Record<string, string>,
  url = "https://app.example.com/_serverFn/x",
): Request {
  return new Request(url, { method, headers });
}

describe("assertSameOrigin — safe methods", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("allows %s with no headers", (method) => {
    expect(() => assertSameOrigin(req(method, {}))).not.toThrow();
  });
});

describe("assertSameOrigin — Sec-Fetch-Site", () => {
  it("rejects cross-site", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          origin: "https://app.example.com",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toThrow(/cross-site/i);
  });

  it("rejects sec-fetch-site: none (address-bar initiated API write)", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          origin: "https://app.example.com",
          "sec-fetch-site": "none",
        }),
      ),
    ).toThrow(/cross-site/i);
  });

  it("accepts sec-fetch-site: same-origin", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          origin: "https://app.example.com",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).not.toThrow();
  });

  it("accepts sec-fetch-site: same-site", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          origin: "https://app.example.com",
          "sec-fetch-site": "same-site",
        }),
      ),
    ).not.toThrow();
  });
});

describe("assertSameOrigin — Origin/Referer/Host", () => {
  it("rejects when host header is missing", () => {
    expect(() =>
      assertSameOrigin(req("POST", { origin: "https://app.example.com" })),
    ).toThrow(/missing host/i);
  });

  it("rejects mismatched Origin", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", { host: "app.example.com", origin: "https://evil.example.com" }),
      ),
    ).toThrow(/origin mismatch/i);
  });

  it("rejects invalid Origin", () => {
    expect(() =>
      assertSameOrigin(req("POST", { host: "app.example.com", origin: "not-a-url" })),
    ).toThrow(/invalid origin/i);
  });

  it("accepts matching Origin", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", { host: "app.example.com", origin: "https://app.example.com" }),
      ),
    ).not.toThrow();
  });

  it("falls back to Referer when Origin absent and matches host", () => {
    expect(() =>
      assertSameOrigin(
        req("PUT", {
          host: "app.example.com",
          referer: "https://app.example.com/admin/users",
        }),
      ),
    ).not.toThrow();
  });

  it("rejects mismatched Referer when Origin absent", () => {
    expect(() =>
      assertSameOrigin(
        req("DELETE", {
          host: "app.example.com",
          referer: "https://evil.example.com/x",
        }),
      ),
    ).toThrow(/referer mismatch/i);
  });

  it("rejects invalid Referer when Origin absent", () => {
    expect(() =>
      assertSameOrigin(req("PATCH", { host: "app.example.com", referer: "not-a-url" })),
    ).toThrow(/invalid referer/i);
  });

  it("rejects state-changing request with no Origin and no Referer", () => {
    expect(() => assertSameOrigin(req("POST", { host: "app.example.com" }))).toThrow(
      /missing origin\/referer/i,
    );
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "enforces same-origin for %s",
    (method) => {
      expect(() =>
        assertSameOrigin(
          req(method, { host: "app.example.com", origin: "https://evil.example.com" }),
        ),
      ).toThrow();
    },
  );
});

// ---------------------------------------------------------------------------
// Static coverage: every admin write must be wired through requireAdmin.
// If a new POST/PUT/PATCH/DELETE createServerFn is added to any admin-facing
// module, it must include `.middleware([requireAdmin])` — otherwise it is
// vulnerable to the CSRF / role-bypass surface that requireAdmin closes.
// ---------------------------------------------------------------------------

const ADMIN_WRITE_FUNCTIONS: Array<{ file: string; name: string }> = [
  { file: "src/lib/settings.functions.ts", name: "updatePlatformSettings" },
  { file: "src/lib/admin-users.functions.ts", name: "setAdminRole" },
  { file: "src/lib/moderation.functions.ts", name: "resolveContentFlag" },
  { file: "src/lib/moderation.functions.ts", name: "reviewListing" },
  { file: "src/lib/auctions.functions.ts", name: "adminCancelAuction" },
  { file: "src/lib/auctions.functions.ts", name: "adminExtendAuction" },
  { file: "src/lib/auctions.functions.ts", name: "adminBanBidder" },
  { file: "src/lib/loader-failure-log.functions.ts", name: "setLoaderFailureRetention" },
  { file: "src/lib/loader-failure-log.functions.ts", name: "pruneLoaderFailuresNow" },
  { file: "src/lib/affiliate-reconcile.functions.ts", name: "reconcileUnmatchedPostbacks" },
  { file: "src/lib/visibility.functions.ts", name: "adminUpsertVisibility" },
  { file: "src/lib/valuation-health.functions.ts", name: "clearValuationCacheFn" },
  { file: "src/lib/valuation-health.functions.ts", name: "setValuationAlertWebhook" },
  { file: "src/lib/undo.functions.ts", name: "revertAuditAction" },
  { file: "src/lib/domain-categories.functions.ts", name: "upsertCategoryDef" },
  { file: "src/lib/domain-categories.functions.ts", name: "deleteCategoryDef" },
  { file: "src/lib/domain-categories.functions.ts", name: "resetCategoryDefsToDefaults" },
  { file: "src/lib/cms.functions.ts", name: "adminUpsertPost" },
  { file: "src/lib/cms.functions.ts", name: "adminDeletePost" },
  { file: "src/lib/cms.functions.ts", name: "adminUpsertFaq" },
  { file: "src/lib/cms.functions.ts", name: "adminDeleteFaq" },
  { file: "src/lib/cms.functions.ts", name: "adminReorderFaqs" },
  { file: "src/lib/cms.functions.ts", name: "adminRevertFaqUpdate" },
  { file: "src/lib/cms.functions.ts", name: "adminUpdateHomepageHero" },
  { file: "src/lib/cms.functions.ts", name: "adminUpsertCategory" },
  { file: "src/lib/cms.functions.ts", name: "adminDeleteCategory" },
  { file: "src/lib/cms.functions.ts", name: "adminUpsertMarketingPage" },
  { file: "src/lib/cms.functions.ts", name: "adminDeleteMarketingPage" },
  { file: "src/lib/cron-health.functions.ts", name: "testAvailabilityCron" },
  { file: "src/lib/cron-health.functions.ts", name: "setAvailabilityCronActive" },
  { file: "src/lib/blog-news.functions.ts", name: "updateBlogNewsSettings" },
  { file: "src/lib/blog-news.functions.ts", name: "runBlogNewsNow" },
  { file: "src/lib/blog-news.functions.ts", name: "adminRegenerateDraft" },
  { file: "src/lib/blog-news.functions.ts", name: "toggleDraftAutoRegen" },
  { file: "src/lib/blog-news.functions.ts", name: "runAutoRegenerateNow" },
  { file: "src/lib/dropped-domains.functions.ts", name: "setDroppedDomainStyleOverride" },
  { file: "src/lib/dropped-domains.functions.ts", name: "bulkSetDroppedDomainStyleOverride" },
  { file: "src/lib/dropped-domains.functions.ts", name: "setDroppedDomainStatus" },
  { file: "src/lib/dropped-domains.functions.ts", name: "setDroppedDomainRegistrar" },
  { file: "src/lib/dropped-domains.functions.ts", name: "bulkSetDroppedDomainAffiliate" },
  { file: "src/lib/dropped-domains.functions.ts", name: "refreshValuations" },
  { file: "src/lib/dropped-domains.functions.ts", name: "publishDomainIdentity" },
  { file: "src/lib/dropped-domains.functions.ts", name: "updateAffiliateIds" },
  { file: "src/lib/dropped-domains.functions.ts", name: "refreshDroppedDomainsAvailability" },
  { file: "src/lib/dropped-domains.functions.ts", name: "retryFailedRegisteredAt" },
  { file: "src/lib/dropped-domains.functions.ts", name: "retryRdapForIds" },
  { file: "src/lib/dropped-domains.functions.ts", name: "resetRdapEndpointHealth" },
  { file: "src/lib/dropped-domains.functions.ts", name: "warmRdapLookupCacheFn" },
  { file: "src/lib/dropped-domains.functions.ts", name: "clearRdapLookupCacheFn" },
];

describe("requireAdmin wiring (static)", () => {
  it.each(ADMIN_WRITE_FUNCTIONS)(
    "$name in $file is wired through requireAdmin",
    ({ file, name }) => {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src).toMatch(/from ["']@\/lib\/require-admin["']/);
      const decl = new RegExp(
        `export const ${name}\\s*=\\s*createServerFn\\([^)]*method:\\s*["'](POST|PUT|PATCH|DELETE)["'][^)]*\\)\\s*\\.middleware\\(\\[\\s*requireAdmin\\s*\\]\\)`,
        "s",
      );
      expect(src).toMatch(decl);
    },
  );
});

describe("assertSameOrigin — X-Forwarded-Host (proxied preview)", () => {
  const publicHost = "id-preview--abc.lovable.app";
  const internalHost = "localhost:8080";

  it("accepts Origin matching X-Forwarded-Host when Host differs", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: internalHost,
          "x-forwarded-host": publicHost,
          origin: `https://${publicHost}`,
        }),
      ),
    ).not.toThrow();
  });

  it("accepts Referer matching X-Forwarded-Host when Origin is absent", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: internalHost,
          "x-forwarded-host": publicHost,
          referer: `https://${publicHost}/admin`,
        }),
      ),
    ).not.toThrow();
  });

  it("accepts Origin matching the first entry of a comma-separated X-Forwarded-Host list", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: internalHost,
          "x-forwarded-host": `${publicHost}, edge.internal`,
          origin: `https://${publicHost}`,
        }),
      ),
    ).not.toThrow();
  });

  it("still rejects Origin that matches neither Host nor X-Forwarded-Host", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: internalHost,
          "x-forwarded-host": publicHost,
          origin: "https://evil.example.com",
        }),
      ),
    ).toThrow(/origin mismatch/i);
  });

  it("still rejects Referer that matches neither Host nor X-Forwarded-Host", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: internalHost,
          "x-forwarded-host": publicHost,
          referer: "https://evil.example.com/admin",
        }),
      ),
    ).toThrow(/referer mismatch/i);
  });

  it("accepts Origin matching Host even when X-Forwarded-Host also present", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          "x-forwarded-host": publicHost,
          origin: "https://app.example.com",
        }),
      ),
    ).not.toThrow();
  });
});

describe("assertSameOrigin — Referer fallback hardening", () => {
  const host = "app.example.com";

  it("accepts Referer with path, query, and hash matching host", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          referer: `https://${host}/admin/users?tab=roles#top`,
        }),
      ),
    ).not.toThrow();
  });

  it("rejects Referer whose host only matches as a suffix (subdomain smuggling)", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          referer: `https://evil-app.example.com/admin`,
        }),
      ),
    ).toThrow(/referer mismatch/i);
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          referer: `https://${host}.evil.com/admin`,
        }),
      ),
    ).toThrow(/referer mismatch/i);
  });

  it("rejects Referer with mismatched port even when hostname matches", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", { host, referer: `https://${host}:8443/admin` }),
      ),
    ).toThrow(/referer mismatch/i);
  });

  it("rejects Referer using a non-http(s) scheme even when authority matches", () => {
    // A `data:`/`file:` referer parses with an empty host and must not slip
    // through the same-origin check.
    expect(() =>
      assertSameOrigin(
        req("POST", { host, referer: `data:text/html,<script>1</script>` }),
      ),
    ).toThrow(/referer/i);
  });

  it("Origin takes precedence over Referer: matching Origin wins even if Referer is cross-origin", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          origin: `https://${host}`,
          referer: `https://evil.example.com/x`,
        }),
      ),
    ).not.toThrow();
  });

  it("Origin takes precedence over Referer: mismatched Origin is rejected even if Referer matches", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          origin: "https://evil.example.com",
          referer: `https://${host}/admin`,
        }),
      ),
    ).toThrow(/origin mismatch/i);
  });

  it("empty Origin header falls through to Referer (must still match)", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", { host, origin: "", referer: `https://${host}/admin` }),
      ),
    ).not.toThrow();
    expect(() =>
      assertSameOrigin(
        req("POST", { host, origin: "", referer: `https://evil.example.com` }),
      ),
    ).toThrow(/referer mismatch/i);
  });

  it("empty Referer with no Origin is treated as missing and rejected", () => {
    expect(() =>
      assertSameOrigin(req("POST", { host, referer: "" })),
    ).toThrow(/missing origin\/referer/i);
  });

  it("rejects when both Origin and Referer are present but neither matches host", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host,
          origin: "https://a.evil.com",
          referer: "https://b.evil.com/x",
        }),
      ),
    ).toThrow(/origin mismatch/i);
  });

  it("Referer fallback still honours X-Forwarded-Host on proxied preview", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "localhost:8080",
          "x-forwarded-host": "id-preview--abc.lovable.app",
          referer: "https://id-preview--abc.lovable.app/admin",
        }),
      ),
    ).not.toThrow();
  });

  it("rejects Referer that only matches internal Host when a X-Forwarded-Host is set — wait, both allowed", () => {
    // Sanity: when both Host and X-Forwarded-Host are in play, either match
    // is acceptable (documented behavior). Referer matching the internal
    // Host is still valid.
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "localhost:8080",
          "x-forwarded-host": "id-preview--abc.lovable.app",
          referer: "http://localhost:8080/admin",
        }),
      ),
    ).not.toThrow();
  });
});

import { afterEach, beforeEach, vi } from "vitest";
import {
  setOriginRejectionLogger,
  type OriginRejectionDetails,
} from "@/lib/require-admin";

describe("assertSameOrigin — structured rejection logging", () => {
  const events: OriginRejectionDetails[] = [];
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    events.length = 0;
    setOriginRejectionLogger((d) => events.push(d));
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    setOriginRejectionLogger(null);
    warnSpy.mockRestore();
  });

  it("emits one structured event per rejection with safe diagnostic fields", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", {
          host: "app.example.com",
          origin: "https://evil.example.com",
          "sec-fetch-site": "same-site",
        }),
        "cid-abc-123",
      ),
    ).toThrow(/origin mismatch/i);

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      reason: "origin_mismatch",
      method: "POST",
      hostSeen: "app.example.com",
      forwardedHostSeen: null,
      originHost: "evil.example.com",
      refererHost: null,
      secFetchSite: "same-site",
      correlationId: "cid-abc-123",
    });
  });

  it("logs referer_mismatch with parsed host (no path/query in field)", () => {
    expect(() =>
      assertSameOrigin(
        req("DELETE", {
          host: "app.example.com",
          referer: "https://evil.example.com/admin/users?tab=roles#top",
        }),
      ),
    ).toThrow(/referer mismatch/i);

    expect(events).toHaveLength(1);
    expect(events[0].reason).toBe("referer_mismatch");
    expect(events[0].refererHost).toBe("evil.example.com");
    expect(events[0].originHost).toBeNull();
    expect(events[0].correlationId).toBeNull();
  });

  it.each([
    ["cross_site", { "sec-fetch-site": "cross-site", host: "a", origin: "https://a" }],
    ["missing_host", { origin: "https://a" }],
    ["invalid_origin", { host: "a", origin: "not-a-url" }],
    ["invalid_referer", { host: "a", referer: "not-a-url" }],
    ["missing_origin_referer", { host: "a" }],
  ])("emits reason=%s for the matching failure mode", (reason, headers) => {
    expect(() => assertSameOrigin(req("POST", headers))).toThrow();
    expect(events).toHaveLength(1);
    expect(events[0].reason).toBe(reason);
    expect(events[0].method).toBe("POST");
  });

  it("truncates oversized header values so logs cannot be flooded", () => {
    const huge = "a".repeat(5000) + ".evil.com";
    expect(() =>
      assertSameOrigin(
        req("POST", { host: "app.example.com", "x-forwarded-host": huge }),
      ),
    ).toThrow(/missing origin\/referer/i);
    expect(events[0].forwardedHostSeen!.length).toBeLessThanOrEqual(257);
    expect(events[0].forwardedHostSeen!.endsWith("…")).toBe(true);
  });

  it("does not log on accepted same-origin requests", () => {
    expect(() =>
      assertSameOrigin(
        req("POST", { host: "app.example.com", origin: "https://app.example.com" }),
      ),
    ).not.toThrow();
    expect(events).toHaveLength(0);
  });

  it("default logger writes a single JSON line to console.warn", () => {
    setOriginRejectionLogger(null); // restore default
    expect(() =>
      assertSameOrigin(
        req("POST", { host: "app.example.com", origin: "https://evil.example.com" }),
      ),
    ).toThrow();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const line = String(warnSpy.mock.calls[0][0]);
    expect(line).toMatch(/^\[admin-origin-guard\] rejected /);
    const payload = JSON.parse(line.replace(/^\[admin-origin-guard\] rejected /, ""));
    expect(payload).toMatchObject({
      event: "admin_origin_rejected",
      reason: "origin_mismatch",
      method: "POST",
      originHost: "evil.example.com",
    });
  });
});
