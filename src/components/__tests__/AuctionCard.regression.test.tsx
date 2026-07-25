// Regression test: `AuctionCard` is the single source of truth for how
// auctions render across `/browse`, `/auctions`, and `/` (homepage). This
// test wires the component with each caller's payload shape and asserts
// the schedule block and bids cell render the same key fields in every
// context — so a future refactor can't silently make one surface drift.
import { describe, expect, it, vi } from "vitest";
import { render, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Stub the router hooks/Link used deep inside DomainCard so the test
// doesn't need a full RouterProvider.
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

// Silence marketplace-side subcomponents that fetch — irrelevant to what
// this regression is guarding.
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

import { AuctionCard } from "@/components/site/AuctionCard";

const now = Date.now();
const startsAt = new Date(now - 24 * 60 * 60 * 1000).toISOString(); // started 1d ago
const endsAt = new Date(now + 6 * 24 * 60 * 60 * 1000).toISOString(); // ends 6d out → ~7d total

// Base listing fields present on every surface.
const baseListing = {
  id: "l_1",
  domain: "vintage.com",
  slug: "vintage-com",
  tld: "com",
  currency: "USD",
  status: "active",
  reserve_price: 100,
} as const;

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

/** All three call sites reduced to their real invocation shape. */
const cases = [
  {
    name: "/browse (flattened auction_* fields)",
    node: (
      <AuctionCard
        listing={{
          ...baseListing,
          auction_starts_at: startsAt,
          auction_ends_at: endsAt,
          auction_current_bid: 250,
          auction_bid_count: 4,
        }}
      />
    ),
  },
  {
    name: "/auctions (explicit auction object)",
    node: (
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: startsAt,
          ends_at: endsAt,
          current_bid: 250,
          starting_bid: 100,
          bid_count: 4,
        }}
      />
    ),
  },
  {
    name: "/ (homepage — starts_at null, ends_at from row)",
    node: (
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: null,
          ends_at: endsAt,
          current_bid: 250,
          starting_bid: 100,
          bid_count: 4,
        }}
      />
    ),
  },
];

describe("AuctionCard regression across /browse, /auctions, /", () => {
  for (const { name, node } of cases) {
    it(`renders schedule + bids consistently on ${name}`, () => {
      const { getByRole } = renderWithClient(node);

      // The schedule block is the labelled group — same aria-label everywhere.
      const schedule = getByRole("group", { name: /auction schedule/i });
      const scoped = within(schedule);

      // Three canonical cells.
      expect(scoped.getByText(/lasts/i)).toBeInTheDocument();
      expect(scoped.getByText(/bids made/i)).toBeInTheDocument();
      // Either "Starts in" (scheduled) or "Status" (live/closed).
      expect(scoped.getByText(/starts in|status/i)).toBeInTheDocument();

      // Bid count cell shows the number we passed in.
      expect(scoped.getByText("4")).toBeInTheDocument();
    });
  }

  it("shows 'No bids' when bid_count is zero, in every shape", () => {
    for (const shape of [
      <AuctionCard
        key="browse"
        listing={{
          ...baseListing,
          auction_starts_at: startsAt,
          auction_ends_at: endsAt,
          auction_current_bid: null,
          auction_bid_count: 0,
        }}
      />,
      <AuctionCard
        key="auctions"
        listing={baseListing}
        auction={{
          starts_at: startsAt,
          ends_at: endsAt,
          current_bid: null,
          starting_bid: 100,
          bid_count: 0,
        }}
      />,
    ]) {
      const { getByRole, unmount } = renderWithClient(shape);
      const scoped = within(getByRole("group", { name: /auction schedule/i }));
      expect(scoped.getByText(/no bids/i)).toBeInTheDocument();
      unmount();
    }
  });
});
