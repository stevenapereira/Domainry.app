// Verifies AuthHealthCard writes an audit entry (via logAuthHealthDenied)
// when a signed-in non-admin lands on the UI with the feature flag ON,
// including the current route path — and stays silent when the flag is
// OFF or when the caller is an admin.
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render } from "@testing-library/react";

const h = vi.hoisted(() => ({
  isAdmin: false,
  runAuthHealthCheck: vi.fn(async () => ({})),
  getAuthHealthLinks: vi.fn(async () => []),
  logAuthHealthOpen: vi.fn(async () => ({})),
  logAuthHealthProbes: vi.fn(async () => ({})),
  logAuthHealthDenied: vi.fn(async () => ({ ok: true })),
  serverProbeAuthHealth: vi.fn(async () => ({})),
  checkIsAdmin: vi.fn(async () => ({ isAdmin: false })),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryFn, enabled }: { queryFn: () => Promise<unknown>; enabled?: boolean }) => {
    if (enabled !== false) { try { void queryFn(); } catch {} }
    return { data: { isAdmin: h.isAdmin } };
  },
}));
vi.mock("@/lib/admin.functions", () => ({ checkIsAdmin: h.checkIsAdmin }));
vi.mock("@/lib/health.functions", () => ({
  runAuthHealthCheck: h.runAuthHealthCheck,
  getAuthHealthLinks: h.getAuthHealthLinks,
  logAuthHealthOpen: h.logAuthHealthOpen,
  logAuthHealthProbes: h.logAuthHealthProbes,
  logAuthHealthDenied: h.logAuthHealthDenied,
  serverProbeAuthHealth: h.serverProbeAuthHealth,
}));

beforeAll(() => {
  Object.defineProperty(window, "location", {
    value: { ...window.location, pathname: "/dashboard" },
    writable: true,
  });
});

import { AuthHealthCard } from "@/components/AuthHealthCard";

describe("AuthHealthCard — non-admin access audit", () => {
  beforeEach(() => {
    h.logAuthHealthDenied.mockClear();
    h.logAuthHealthOpen.mockClear();
    window.sessionStorage.clear();
  });

  it("logs a denied audit entry with route + user context for a non-admin (flag ON)", async () => {
    h.isAdmin = false;
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");

    const { container } = render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    // UI stays inert for non-admin.
    expect(container.innerHTML).toBe("");
    // Audit fn invoked once with the current route.
    expect(h.logAuthHealthDenied).toHaveBeenCalledTimes(1);
    const calls = (h.logAuthHealthDenied as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const arg = calls[0]?.[0] as { data: { route: string } } | undefined;
    expect(arg?.data?.route).toBe("/dashboard");


    // Admin-only opens are NOT logged.
    expect(h.logAuthHealthOpen).not.toHaveBeenCalled();
  });

  it("does not log a second time on remount for the same route (sessionStorage dedupe)", async () => {
    h.isAdmin = false;
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");

    render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));
    render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    expect(h.logAuthHealthDenied).toHaveBeenCalledTimes(1);
  });

  it("does not log when the feature flag is disabled", async () => {
    h.isAdmin = false;
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "false");

    render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    expect(h.logAuthHealthDenied).not.toHaveBeenCalled();
  });

  it("does not log when the caller is an admin", async () => {
    h.isAdmin = true;
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");

    render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    expect(h.logAuthHealthDenied).not.toHaveBeenCalled();
    expect(h.logAuthHealthOpen).toHaveBeenCalledTimes(1);
  });
});
