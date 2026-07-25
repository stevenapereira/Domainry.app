import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

let mockIsAdmin = false;

// Spy on every Auth-health server fn to prove none is invoked at load time.
const runAuthHealthCheck = vi.fn(async () => ({ ok: true, checkedAt: "", checks: [] }));
const getAuthHealthLinks = vi.fn(async () => []);
const logAuthHealthOpen = vi.fn(async () => ({ ok: true as const }));
const logAuthHealthProbes = vi.fn(async () => ({ ok: true as const }));
const logAuthHealthDenied = vi.fn(async () => ({ ok: true as const }));


vi.mock("@/lib/health.functions", () => ({
  runAuthHealthCheck,
  getAuthHealthLinks,
  logAuthHealthOpen,
  logAuthHealthProbes,
  logAuthHealthDenied,
}));

// Track whether the AuthHealthCard module is ever imported / rendered.
const cardRendered = vi.fn();
vi.mock("@/components/AuthHealthCard", () => ({
  AuthHealthCard: () => {
    cardRendered();
    return <div>Auth health</div>;
  },
}));

// Sibling admin widgets are out of scope here (they do their own data fetching).
vi.mock("@/components/ValuationHealthCard", () => ({ ValuationHealthCard: () => null }));
vi.mock("@/components/HumbleworthLiveBadge", () => ({ HumbleworthLiveBadge: () => null }));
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
  useQuery: ({ queryFn }: { queryFn: () => unknown }) => {
    try {
      queryFn();
    } catch {}
    return { data: { isAdmin: mockIsAdmin } };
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

// Global fetch spy — any Auth-health probe attempted from the browser side
// would go through this. Non-admins must never trip it.
const fetchSpy = vi.fn(async () => new Response("", { status: 200 }));
vi.stubGlobal("fetch", fetchSpy);

vi.mock("@/lib/admin.functions", () => ({
  checkIsAdmin: vi.fn(async () => ({ isAdmin: mockIsAdmin })),
}));

import { AdminOnlyAuthHealth } from "@/routes/_authenticated/dashboard";

describe("Dashboard — no Auth-health network activity for regular users", () => {
  it("does not invoke any Auth-health server fn or render the card", async () => {
    mockIsAdmin = false;
    runAuthHealthCheck.mockClear();
    getAuthHealthLinks.mockClear();
    logAuthHealthOpen.mockClear();
    logAuthHealthProbes.mockClear();
    cardRendered.mockClear();
    fetchSpy.mockClear();

    render(<AdminOnlyAuthHealth />);

    // Give any accidental lazy import / microtask a chance to flush.
    await new Promise((r) => setTimeout(r, 30));

    expect(runAuthHealthCheck).not.toHaveBeenCalled();
    expect(getAuthHealthLinks).not.toHaveBeenCalled();
    expect(logAuthHealthOpen).not.toHaveBeenCalled();
    expect(logAuthHealthProbes).not.toHaveBeenCalled();
    expect(cardRendered).not.toHaveBeenCalled();

    // No fetch to auth/v1/*, /_serverFn/*, or the app auth routes.
    const suspiciousCalls = (fetchSpy.mock.calls as unknown as Array<[unknown]>).filter(
      ([input]) => {
        const url =
          typeof input === "string" ? input : String(input ?? "");
        return /(auth\/v1|_serverFn|\/auth(\?|$)|health)/i.test(url);
      },
    );
    expect(suspiciousCalls).toEqual([]);

    // Fallback UI is what regular users see.
    expect(screen.getByText(/tips to sell faster/i)).toBeInTheDocument();
  });

  it("admins DO trigger the Auth-health path (control case)", async () => {
    mockIsAdmin = true;
    cardRendered.mockClear();

    render(<AdminOnlyAuthHealth />);
    // Wait for lazy import to resolve.
    expect(await screen.findByText(/auth health/i)).toBeInTheDocument();
    expect(cardRendered).toHaveBeenCalled();
  });
});
