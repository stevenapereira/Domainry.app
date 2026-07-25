// Confirms AuthHealthCard performs zero network activity when the current
// user is not an admin, even if it is mounted directly (bypassing the
// dashboard's AdminOnlyAuthHealth wrapper). Covers both the disabled and
// enabled feature-flag states — non-admins must never trigger fetch,
// XHR, sendBeacon, or any of the health server functions.
import { describe, expect, it, vi, beforeEach, beforeAll, afterAll } from "vitest";
import { render } from "@testing-library/react";

const h = vi.hoisted(() => ({
  checkIsAdmin: vi.fn(async () => ({ isAdmin: false })),
  runAuthHealthCheck: vi.fn(async () => ({})),
  getAuthHealthLinks: vi.fn(async () => []),
  logAuthHealthOpen: vi.fn(async () => ({})),
  logAuthHealthProbes: vi.fn(async () => ({})),
  serverProbeAuthHealth: vi.fn(async () => ({})),
  logAuthHealthDenied: vi.fn(async () => ({})),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  // Mirror the flag-aware behaviour: only invoke the queryFn when the
  // consumer enables the query. The real useQuery does the same, so a
  // disabled query never fires checkIsAdmin.
  useQuery: ({ queryFn, enabled }: { queryFn: () => Promise<unknown>; enabled?: boolean }) => {
    if (enabled !== false) {
      try { void queryFn(); } catch {}
    }
    return { data: { isAdmin: false } };
  },
}));
vi.mock("@/lib/admin.functions", () => ({ checkIsAdmin: h.checkIsAdmin }));
vi.mock("@/lib/health.functions", () => ({
  runAuthHealthCheck: h.runAuthHealthCheck,
  getAuthHealthLinks: h.getAuthHealthLinks,
  logAuthHealthOpen: h.logAuthHealthOpen,
  logAuthHealthProbes: h.logAuthHealthProbes,
  serverProbeAuthHealth: h.serverProbeAuthHealth,
  logAuthHealthDenied: h.logAuthHealthDenied,
}));

const fetchSpy = vi.fn(async () => new Response("", { status: 200 }));
const sendBeaconSpy = vi.fn(() => true);
const xhrOpenSpy = vi.fn();

beforeAll(() => {
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("navigator", {
    ...globalThis.navigator,
    sendBeacon: sendBeaconSpy,
  });
  // Wrap XHR.open so we detect any legacy request path too.
  const OrigXHR = globalThis.XMLHttpRequest;
  class SpyXHR extends OrigXHR {
    open(method: string, url: string | URL, async = true, username?: string | null, password?: string | null) {
      xhrOpenSpy(method, url, async, username, password);
      return super.open(method, url, async, username ?? null, password ?? null);
    }
  }
  vi.stubGlobal("XMLHttpRequest", SpyXHR);

});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

import { AuthHealthCard } from "@/components/AuthHealthCard";

function assertNoNetworkOrHealthCalls() {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(sendBeaconSpy).not.toHaveBeenCalled();
  expect(xhrOpenSpy).not.toHaveBeenCalled();
  expect(h.getAuthHealthLinks).not.toHaveBeenCalled();
  expect(h.logAuthHealthOpen).not.toHaveBeenCalled();
  expect(h.logAuthHealthProbes).not.toHaveBeenCalled();
  expect(h.runAuthHealthCheck).not.toHaveBeenCalled();
  expect(h.serverProbeAuthHealth).not.toHaveBeenCalled();
}

describe("AuthHealthCard — non-admin performs zero network activity when mounted directly", () => {
  beforeEach(() => {
    fetchSpy.mockClear();
    sendBeaconSpy.mockClear();
    xhrOpenSpy.mockClear();
    h.checkIsAdmin.mockClear();
    h.getAuthHealthLinks.mockClear();
    h.logAuthHealthOpen.mockClear();
    h.logAuthHealthProbes.mockClear();
    h.runAuthHealthCheck.mockClear();
    h.serverProbeAuthHealth.mockClear();
  });

  it("with the feature flag ENABLED, a non-admin triggers no fetch/XHR/beacon and no health fns", async () => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");

    const { container } = render(<AuthHealthCard />);
    // Flush any queued microtasks/effects.
    await new Promise((r) => setTimeout(r, 0));

    expect(container.innerHTML).toBe("");
    assertNoNetworkOrHealthCalls();
  });

  it("with the feature flag DISABLED, even the admin lookup is skipped for non-admins", async () => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "false");

    const { container } = render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    expect(container.innerHTML).toBe("");
    expect(h.checkIsAdmin).not.toHaveBeenCalled();
    assertNoNetworkOrHealthCalls();
  });
});
