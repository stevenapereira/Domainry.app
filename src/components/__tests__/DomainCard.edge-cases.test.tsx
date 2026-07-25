// Edge-case regression for `DomainCard`. Loaders can hand us listings
// with missing, malformed, or out-of-range fields (a numeric column that
// arrived as NaN, a blank currency, an unparseable `registered_at`, a
// drops score outside 0-100). We render each pathological shape and
// assert the card stays safe: it never leaks "NaN" / "$NaN" / "Invalid
// Date" into the DOM, it doesn't throw, and the domain name and any
// resolvable price still show up.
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

import { DomainCard } from "@/components/site/cards";

function renderWithClient(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

// Every card render is checked against these guardrails: no bare "NaN",
// no Intl currency crash ("$NaN"), no unformatted "Invalid Date".
function assertNoRenderPoison(container: HTMLElement) {
  const text = container.textContent ?? "";
  expect(text).not.toMatch(/\bNaN\b/);
  expect(text).not.toMatch(/\$NaN/);
  expect(text).not.toMatch(/Invalid Date/);
  // Intl.NumberFormat would otherwise produce "∞" for Infinity — treat
  // that as poison too since it's meaningless in a price cell.
  expect(text).not.toMatch(/[∞]/);
}

const baseBuy = {
  id: "l_bad_buy",
  domain: "corrupt.com",
  slug: "corrupt-com",
  tld: "com",
  listing_type: "buy" as const,
  monthly_price: null,
  currency: "USD",
  status: "active",
};

describe("DomainCard edge-case regression", () => {
  it("does not render 'NaN' when buy_price arrives as NaN", () => {
    const { container, getAllByText } = renderWithClient(
      <DomainCard listing={{ ...baseBuy, buy_price: Number.NaN as unknown as number }} />,
    );
    assertNoRenderPoison(container);
    // Domain name still visible so the tile isn't blank.
    expect(getAllByText("corrupt.com").length).toBeGreaterThan(0);
  });

  it("does not render '∞' when buy_price arrives as Infinity", () => {
    const { container } = renderWithClient(
      <DomainCard listing={{ ...baseBuy, buy_price: Number.POSITIVE_INFINITY as unknown as number }} />,
    );
    assertNoRenderPoison(container);
  });

  it("survives a blank / malformed currency code without crashing Intl", () => {
    const { container, getAllByText } = renderWithClient(
      <DomainCard
        listing={{
          ...baseBuy,
          buy_price: 1200,
          // Non-ISO currency would throw inside Intl.NumberFormat.
          currency: "" as unknown as string,
        }}
      />,
    );
    assertNoRenderPoison(container);
    expect(getAllByText("corrupt.com").length).toBeGreaterThan(0);
  });

  it("renders the em-dash placeholder when both buy and monthly price are missing", () => {
    const { container, getByText } = renderWithClient(
      <DomainCard listing={{ ...baseBuy, buy_price: null, monthly_price: null }} />,
    );
    assertNoRenderPoison(container);
    // Falls through to the "—" fallback (see DomainCard footer).
    expect(getByText("—")).toBeInTheDocument();
  });

  it("clamps an out-of-range drops_score and doesn't crash on NaN", () => {
    for (const score of [200, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { container, unmount } = renderWithClient(
        <DomainCard
          listing={{
            ...baseBuy,
            buy_price: 500,
            drops_score: score as unknown as number,
          }}
        />,
      );
      assertNoRenderPoison(container);
      unmount();
    }
  });

  it("ignores an unparseable registered_at without emitting 'Invalid Date'", () => {
    const { container } = renderWithClient(
      <DomainCard
        listing={{
          ...baseBuy,
          buy_price: 500,
          registered_at: "not-a-real-date",
          age_source: "rdap",
        }}
      />,
    );
    assertNoRenderPoison(container);
  });

  it("handles an auction with corrupted currentBid and reserve_price without leaking NaN", () => {
    const endsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const { container } = renderWithClient(
      <DomainCard
        listing={{
          id: "l_bad_auction",
          domain: "wrecked.io",
          slug: "wrecked-io",
          tld: "io",
          listing_type: "auction",
          buy_price: null,
          monthly_price: null,
          reserve_price: Number.NaN as unknown as number,
          currency: "USD",
          status: "active",
        }}
        endsAt={endsAt}
        currentBid={Number.NaN as unknown as number}
        bidCount={0}
      />,
    );
    assertNoRenderPoison(container);
  });

  it("renders a rent listing when min_rental_months is missing or malformed", () => {
    for (const months of [undefined, null, Number.NaN, -3]) {
      const { container, unmount } = renderWithClient(
        <DomainCard
          listing={{
            id: "l_rent_bad",
            domain: "leaseless.co",
            slug: "leaseless-co",
            tld: "co",
            listing_type: "rent",
            buy_price: null,
            monthly_price: 199,
            min_rental_months: months as unknown as number | null,
            currency: "USD",
            status: "active",
          }}
        />,
      );
      assertNoRenderPoison(container);
      unmount();
    }
  });

  it("renders when optional metadata fields are entirely absent", () => {
    // Strip everything optional off the Listing type — simulates a loader
    // that returned only the minimum shape.
    const { container, getAllByText } = renderWithClient(
      <DomainCard
        listing={{
          id: "l_min",
          domain: "bare.app",
          slug: "bare-app",
          tld: "app",
          listing_type: "buy",
          buy_price: 750,
          monthly_price: null,
          currency: "USD",
          status: "active",
        }}
      />,
    );
    assertNoRenderPoison(container);
    expect(getAllByText("bare.app").length).toBeGreaterThan(0);
  });
});
