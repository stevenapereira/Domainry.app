import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Track admin flag between cases
let mockIsAdmin = false;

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
vi.mock("@/lib/admin.functions", () => ({
  checkIsAdmin: vi.fn(async () => ({ isAdmin: mockIsAdmin })),
}));
vi.mock("@/components/AuthHealthCard", () => ({
  AuthHealthCard: () => (
    <div>
      <h2>Auth health</h2>
      <button>Probe all</button>
    </div>
  ),
}));

import { AdminOnlyAuthHealth } from "@/routes/_authenticated/dashboard";

describe("AdminOnlyAuthHealth dashboard gating", () => {
  it("renders the friendly seller tips (no operator panel) for non-admins", () => {
    mockIsAdmin = false;
    render(<AdminOnlyAuthHealth />);
    expect(screen.queryByText(/auth health/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /probe all/i })).toBeNull();
    expect(screen.getByText(/tips to sell faster/i)).toBeInTheDocument();
  });

  it("renders the Auth health card and probe controls for admins", async () => {
    mockIsAdmin = true;
    render(<AdminOnlyAuthHealth />);
    expect(await screen.findByText(/auth health/i)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /probe all/i })).toBeInTheDocument();
  });
});
