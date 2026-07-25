// Edge-case regression tests for AuctionCard.
//
// Loader data can drift — nulls in schedule fields, NaN from divide-by-zero
// aggregates, string-typed counts from JSON, unparseable ISO strings. The
// card must render safely (no crash, no visible "NaN", no negative counts)
// in every one of those cases. If any of these regress, the whole grid
// takes down `/browse`, `/auctions`, or `/`.
import { describe, expect, it, vi } from "vitest";
import { render, within } from "@testing-library/react";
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

describe("AuctionCard — missing schedule data", () => {
  it("omits the schedule block when ends_at is null (flattened shape)", () => {
    const { queryByRole, getAllByText } = renderWithClient(
      <AuctionCard
        listing={{
          ...baseListing,
          auction_starts_at: null,
          auction_ends_at: null,
          auction_current_bid: null,
          auction_bid_count: null,
        }}
      />,
    );
    // No schedule block, but the card itself still renders (domain visible).
    expect(queryByRole("group", { name: /auction schedule/i })).toBeNull();
    expect(getAllByText(/vintage/i).length).toBeGreaterThan(0);
  });

  it("omits the schedule block when ends_at is null (explicit auction object)", () => {
    const { queryByRole } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{ starts_at: null, ends_at: null, current_bid: null, bid_count: null }}
      />,
    );
    expect(queryByRole("group", { name: /auction schedule/i })).toBeNull();
  });

  it("treats an unparseable ends_at string as missing rather than rendering 'Invalid Date'", () => {
    const { queryByRole, queryByText } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: null,
          ends_at: "not-a-real-iso",
          current_bid: null,
          bid_count: 0,
        }}
      />,
    );
    expect(queryByRole("group", { name: /auction schedule/i })).toBeNull();
    expect(queryByText(/invalid date/i)).toBeNull();
    expect(queryByText(/nan/i)).toBeNull();
  });
});

describe("AuctionCard — malformed bid totals", () => {
  const endsAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const startsAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const badBidCases: Array<{ label: string; value: unknown }> = [
    { label: "undefined", value: undefined },
    { label: "null", value: null },
    { label: "NaN", value: Number.NaN },
    { label: "negative", value: -5 },
    { label: "Infinity", value: Number.POSITIVE_INFINITY },
    { label: "string '3'", value: "3" as unknown as number },
    { label: "non-numeric string", value: "banana" as unknown as number },
    { label: "float 4.7", value: 4.7 },
  ];

  for (const { label, value } of badBidCases) {
    it(`renders safely when bid_count is ${label}`, () => {
      const { getByRole, queryByText } = renderWithClient(
        <AuctionCard
          listing={baseListing}
          auction={{
            starts_at: startsAt,
            ends_at: endsAt,
            current_bid: null,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            bid_count: value as any,
          }}
        />,
      );
      const scoped = within(getByRole("group", { name: /auction schedule/i }));
      // The bids cell must always exist and never leak "NaN"/negative text.
      expect(scoped.getByText(/bids made/i)).toBeInTheDocument();
      expect(queryByText(/nan/i)).toBeNull();
      expect(queryByText(/-\d/)).toBeNull();
      expect(queryByText(/infinity/i)).toBeNull();
    });
  }

  it("coerces the numeric string '3' into a real count of 3", () => {
    const { getByRole } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: startsAt,
          ends_at: endsAt,
          current_bid: null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          bid_count: "3" as any,
        }}
      />,
    );
    const scoped = within(getByRole("group", { name: /auction schedule/i }));
    expect(scoped.getByText("3")).toBeInTheDocument();
  });

  it("floors fractional counts (4.7 → 4) instead of showing a decimal", () => {
    const { getByRole } = renderWithClient(
      <AuctionCard
        listing={baseListing}
        auction={{
          starts_at: startsAt,
          ends_at: endsAt,
          current_bid: null,
          bid_count: 4.7,
        }}
      />,
    );
    const scoped = within(getByRole("group", { name: /auction schedule/i }));
    expect(scoped.getByText("4")).toBeInTheDocument();
  });
});
