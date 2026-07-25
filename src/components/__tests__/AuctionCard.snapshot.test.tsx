// Visual snapshot regression for `AuctionCard`. We serialize the rendered
// DOM for the canonical states — a live auction with bids and a live
// auction with zero bids — and lock them in with `toMatchSnapshot`. Any
// future edit that changes the card's structure, labels, ordering, or
// class names has to consciously update the snapshot, so unintended UI
// drift shows up as a failing test instead of a silent regression.
//
// Only presentational subtrees are asserted. Fetching/interactive bits
// (favorites, quick-view, valuation, logo, router link) are stubbed so
// the snapshot is stable and independent of network/router state.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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

import { AuctionCard } from "@/components/site/cards";

// Fixed timestamps (relative to a frozen "now") keep the snapshot
// deterministic across runs. `AuctionCard`'s schedule block reads
// `Date.now()` internally, so we freeze the clock too.
const FROZEN_NOW = new Date("2026-07-17T12:00:00.000Z").getTime();
const STARTS_AT = new Date(FROZEN_NOW - 24 * 60 * 60 * 1000).toISOString();
const ENDS_AT = new Date(FROZEN_NOW + 6 * 24 * 60 * 60 * 1000).toISOString();

const baseListing = {
  id: "l_snapshot",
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

describe("AuctionCard visual snapshots", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FROZEN_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("matches snapshot: live auction with bids", () => {
    const { container } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: STARTS_AT,
          ends_at: ENDS_AT,
          current_bid: 250,
          starting_bid: 100,
          bid_count: 4,
        }}
      />,
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it("matches snapshot: live auction with zero bids", () => {
    const { container } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: STARTS_AT,
          ends_at: ENDS_AT,
          current_bid: null,
          starting_bid: 100,
          bid_count: 0,
        }}
      />,
    );
    expect(container.firstChild).toMatchSnapshot();
  });
});

// Vitest globals — imported here so the file works whether or not the
// project has `globals: true` in its Vitest config.
import { beforeEach, afterEach } from "vitest";
