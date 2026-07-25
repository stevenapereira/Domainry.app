// Regression test: `DomainCard` is the single source of truth for how a
// domain tile renders across `/browse`, `/auctions`, and `/` (homepage).
// This wires the component with each caller's real payload shape and
// asserts the two identity fields users rely on to scan the grid — the
// domain name and the availability/status chip — are present and
// consistent everywhere. A future refactor that breaks one surface will
// fail this test instead of silently drifting in production.
import { describe, expect, it, vi } from "vitest";
import { render, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Stub router bits so we don't need a full RouterProvider just to render
// a card. `Link` becomes a plain anchor; `useNavigate` is a noop.
vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@tanstack/react-router");
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    Link: ({ children, ...rest }: { children: React.ReactNode } & Record<string, unknown>) =>
      // eslint-disable-next-line jsx-a11y/anchor-is-valid
      <a {...(rest as Record<string, unknown>)}>{children}</a>,
  };
});

// Neutralise subcomponents that fetch or hit the network — they are not
// what this regression is guarding.
vi.mock("@/components/site/FavoriteButton", () => ({
  FavoriteButton: () => <div data-testid="favorite-button-stub" />,
}));
vi.mock("@/components/site/DomainQuickView", () => ({
  DomainQuickView: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/site/HumbleworthValuation", () => ({
  ValuationRect: () => <div data-testid="valuation-rect-stub" />,
}));
vi.mock("@/components/DomainLogo", () => ({
  DomainLogo: () => <div data-testid="domain-logo-stub" />,
}));

import { DomainCard, AuctionCard } from "@/components/site/cards";

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const endsAt = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString();

// Each entry mirrors the actual invocation on that route.
const cases = [
  {
    name: "/browse (buy listing rendered via DomainCard)",
    domain: "vintage.com",
    node: (
      <DomainCard
        listing={{
          id: "l_buy",
          domain: "vintage.com",
          slug: "vintage-com",
          tld: "com",
          listing_type: "buy",
          buy_price: 9500,
          monthly_price: null,
          currency: "USD",
          status: "active",
        }}
      />
    ),
  },
  {
    name: "/ homepage (rent listing rendered via DomainCard)",
    domain: "atelier.io",
    node: (
      <DomainCard
        listing={{
          id: "l_rent",
          domain: "atelier.io",
          slug: "atelier-io",
          tld: "io",
          listing_type: "rent",
          buy_price: null,
          monthly_price: 120,
          min_rental_months: 3,
          currency: "USD",
          status: "active",
        }}
      />
    ),
  },
  {
    name: "/auctions (auction rendered via shared AuctionCard → DomainCard)",
    domain: "brasswork.co",
    node: (
      <AuctionCard
        listing={{
          id: "l_auction",
          domain: "brasswork.co",
          slug: "brasswork-co",
          tld: "co",
          currency: "USD",
          status: "active",
          reserve_price: 100,
        }}
        auction={{
          starts_at: null,
          ends_at: endsAt,
          current_bid: 250,
          starting_bid: 100,
          bid_count: 3,
        }}
      />
    ),
  },
];

describe("DomainCard regression across /browse, /auctions, /", () => {
  for (const { name, domain, node } of cases) {
    it(`shows the domain name and availability chip on ${name}`, () => {
      const { getByRole, getAllByText } = renderWithClient(node);

      // Domain name is the primary identifier — must be visible in the DOM.
      expect(getAllByText(domain).length).toBeGreaterThan(0);

      // Availability chip uses role="status" with a stable aria-label prefix
      // — that same shape is what assistive tech and this test read.
      const chip = getByRole("status", { name: /listing status:/i });
      // Every case above is an active listing, so the label must read Available.
      expect(within(chip).getByText(/available/i)).toBeInTheDocument();
    });
  }

  it("reflects a terminal 'sold' status with the Sold chip", () => {
    const { getByRole } = renderWithClient(
      <DomainCard
        listing={{
          id: "l_sold",
          domain: "closed.com",
          slug: "closed-com",
          tld: "com",
          listing_type: "buy",
          buy_price: 5000,
          monthly_price: null,
          currency: "USD",
          status: "sold",
        }}
      />,
    );
    const chip = getByRole("status", { name: /listing status: sold/i });
    expect(within(chip).getByText(/sold/i)).toBeInTheDocument();
  });
});
