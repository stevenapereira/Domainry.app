import { describe, expect, it, vi, beforeAll } from "vitest";
import { render } from "@testing-library/react";

beforeAll(() => {
  vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");
});


const h = vi.hoisted(() => ({
  mockIsAdmin: false,
  checkIsAdmin: vi.fn(),
  getAuthHealthLinks: vi.fn(async () => []),
  logAuthHealthOpen: vi.fn(async () => ({})),
  runAuthHealthCheck: vi.fn(async () => ({})),
  logAuthHealthProbes: vi.fn(async () => ({})),
  serverProbeAuthHealth: vi.fn(async () => ({})),
  logAuthHealthDenied: vi.fn(async () => ({})),
}));
h.checkIsAdmin.mockImplementation(async () => ({ isAdmin: h.mockIsAdmin }));

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryFn }: { queryFn: () => Promise<unknown> }) => {
    try { void queryFn(); } catch {}
    return { data: { isAdmin: h.mockIsAdmin } };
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


import { AuthHealthCard } from "@/components/AuthHealthCard";

describe("AuthHealthCard self-gating", () => {
  it("renders nothing and fires no health calls for non-admin viewers", () => {
    h.mockIsAdmin = false;
    h.getAuthHealthLinks.mockClear();
    h.logAuthHealthOpen.mockClear();
    h.runAuthHealthCheck.mockClear();
    h.serverProbeAuthHealth.mockClear();

    const { container } = render(<AuthHealthCard />);

    expect(container.innerHTML).toBe("");
    expect(h.getAuthHealthLinks).not.toHaveBeenCalled();
    expect(h.logAuthHealthOpen).not.toHaveBeenCalled();
    expect(h.runAuthHealthCheck).not.toHaveBeenCalled();
    expect(h.serverProbeAuthHealth).not.toHaveBeenCalled();
  });

  it("renders the panel for admin viewers", async () => {
    h.mockIsAdmin = true;
    h.getAuthHealthLinks.mockClear();
    h.logAuthHealthOpen.mockClear();

    const { container } = render(<AuthHealthCard />);
    await new Promise((r) => setTimeout(r, 0));

    expect(container.innerHTML).not.toBe("");
    expect(h.getAuthHealthLinks).toHaveBeenCalled();
    expect(h.logAuthHealthOpen).toHaveBeenCalled();
  });

  it("renders nothing for admins when the VITE_ENABLE_AUTH_HEALTH flag is off", () => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "false");
    h.mockIsAdmin = true;
    h.getAuthHealthLinks.mockClear();
    h.logAuthHealthOpen.mockClear();
    h.checkIsAdmin.mockClear();

    const { container } = render(<AuthHealthCard />);

    expect(container.innerHTML).toBe("");
    expect(h.getAuthHealthLinks).not.toHaveBeenCalled();
    expect(h.logAuthHealthOpen).not.toHaveBeenCalled();

    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH", "true");
  });
});


