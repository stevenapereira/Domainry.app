import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const h = vi.hoisted(() => ({
  mockIsAdmin: false,
  checkIsAdmin: vi.fn(),
}));
h.checkIsAdmin.mockImplementation(async () => ({ isAdmin: h.mockIsAdmin }));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useNavigate: () => () => {},
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryFn }: { queryFn: () => Promise<unknown> }) => {
    try { void queryFn(); } catch {}
    return { data: { isAdmin: h.mockIsAdmin } };
  },
  useSuspenseQuery: () => ({ data: { listings: [], bids: [], offers: [] } }),
  queryOptions: (o: unknown) => o,
}));
vi.mock("@/components/site/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/site/SiteFooter", () => ({ SiteFooter: () => null }));
vi.mock("@/lib/marketplace.functions", () => ({
  listMyListings: vi.fn(),
  listMyBids: vi.fn(),
  listMyOffers: vi.fn(),
}));
vi.mock("@/lib/format", () => ({ formatPrice: (n: number) => String(n) }));
vi.mock("@/lib/admin.functions", () => ({ checkIsAdmin: h.checkIsAdmin }));
vi.mock("@/lib/health.functions", () => ({
  runAuthHealthCheck: vi.fn(),
  getAuthHealthLinks: vi.fn(async () => []),
  logAuthHealthOpen: vi.fn(),
  logAuthHealthProbes: vi.fn(),
  serverProbeAuthHealth: vi.fn(),
  logAuthHealthDenied: vi.fn(),
}));

import { AdminOnlyAuthHealth } from "@/routes/_authenticated/dashboard";

const FORBIDDEN = [
  /cloudflare/i,
  /\bWAF\b/,
  /CF blocked/i,
  /supabase/i,
  /\/auth\/v1\/health/i,
  /\/auth\/v1\/settings/i,
  /SSL\/TLS/i,
];

describe("Dashboard non-admin copy regression", () => {
  it("never surfaces internal infra labels to non-admin viewers", () => {
    h.mockIsAdmin = false;
    const { container } = render(<AdminOnlyAuthHealth />);
    const text = container.textContent ?? "";
    for (const pattern of FORBIDDEN) {
      expect(text, `leaked ${pattern}`).not.toMatch(pattern);
    }
  });
});
