import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import * as React from "react";

// ---- Router / server-fn / env mocks (must be hoisted before importing route) ----
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children: ReactNode }) => {
    const href = params ? Object.entries(params).reduce((a, [k, v]) => a.replace(`$${k}`, v), to) : to;
    return <a href={href} {...rest}>{children}</a>;
  },
  createFileRoute: (_path: string) => (config: unknown) => {
    // Return the object so we can reach Route.useSearch in the component under test.
    return config;
  },
}));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/payments.functions", () => ({ getCheckoutSessionStatus: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripeEnvironment: vi.fn(() => "sandbox") }));
vi.mock("@/components/site/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/site/SiteFooter", () => ({ SiteFooter: () => null }));

// ---- Toast spy (hoisted so vi.mock factory can reference it) ----
const { toastFn } = vi.hoisted(() => {
  const fn = vi.fn() as unknown as ((...args: unknown[]) => void) & {
    success: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  fn.success = vi.fn();
  fn.error = vi.fn();
  return { toastFn: fn };
});
vi.mock("sonner", () => ({ toast: toastFn }));

// ---- useQuery / search mocks: driven per test ----
let currentSearch: { session_id?: string } = {};
let currentQuery: { data: unknown; isLoading: boolean; isError: boolean; refetch: () => void; isFetching: boolean } = {
  data: undefined,
  isLoading: false,
  isError: false,
  refetch: () => {},
  isFetching: false,
};
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => currentQuery,
  queryOptions: (o: unknown) => o,
}));

// Import AFTER mocks are registered.
import * as CheckoutReturnModule from "@/routes/checkout.return";

// The route file exports `Route` (from createFileRoute). Grab the component and
// point Route.useSearch at our per-test search state.
const routeConfig = (CheckoutReturnModule.Route as unknown as { component: () => React.ReactElement });
(CheckoutReturnModule.Route as unknown as { useSearch: () => typeof currentSearch }).useSearch = () => currentSearch;
const CheckoutReturn = routeConfig.component;

function setup({
  session_id,
  data,
  isLoading = false,
  isError = false,
}: {
  session_id?: string;
  data?: unknown;
  isLoading?: boolean;
  isError?: boolean;
}) {
  currentSearch = { session_id };
  currentQuery = { data, isLoading, isError, refetch: () => {}, isFetching: false };
  return render(<CheckoutReturn />);
}

beforeEach(() => {
  toastFn.success.mockClear();
  toastFn.error.mockClear();
  (toastFn as unknown as ReturnType<typeof vi.fn>).mockClear();
});

describe("CheckoutReturn — toast fires per resolved state", () => {
  it("fires toast.success on success", () => {
    setup({ session_id: "cs_1", data: { state: "complete", payment_status: "paid", domain: "foo.com", amount_total: 4200, currency: "usd", mode: "payment", slug: "foo-com" } });
    expect(toastFn.success).toHaveBeenCalledWith("Payment confirmed", expect.objectContaining({ description: expect.any(String) }));
  });

  it("fires toast.error on unpaid", () => {
    setup({ session_id: "cs_1", data: { state: "complete", payment_status: "unpaid", slug: "foo-com" } });
    expect(toastFn.error).toHaveBeenCalledWith("Payment failed", expect.any(Object));
  });

  it("fires neutral toast on expired", () => {
    setup({ session_id: "cs_1", data: { state: "expired", slug: "foo-com" } });
    expect(toastFn).toHaveBeenCalledWith("Checkout expired", expect.any(Object));
  });

  it("fires neutral toast on open/abandoned", () => {
    setup({ session_id: "cs_1", data: { state: "open", slug: "foo-com" } });
    expect(toastFn).toHaveBeenCalledWith("Checkout not completed", expect.any(Object));
  });

  it("fires toast.error on network error", () => {
    setup({ session_id: "cs_1", isError: true });
    expect(toastFn.error).toHaveBeenCalledWith("Couldn't verify payment", expect.any(Object));
  });

  it("fires neutral toast on empty session", () => {
    setup({});
    expect(toastFn).toHaveBeenCalledWith("No checkout session", expect.any(Object));
  });

  it("does NOT fire while loading", () => {
    setup({ session_id: "cs_1", isLoading: true });
    expect(toastFn).not.toHaveBeenCalled();
    expect(toastFn.success).not.toHaveBeenCalled();
    expect(toastFn.error).not.toHaveBeenCalled();
  });
});

describe("CheckoutReturn — InlineBanner renders above the state panel", () => {
  function assertBannerBefore(headlineMatcher: RegExp) {
    const alert = screen.getByRole("alert");
    const headline = screen.getByRole("heading", { level: 1, name: headlineMatcher });
    // Node.DOCUMENT_POSITION_FOLLOWING (0x04): headline follows alert in document order.
    expect(alert.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  it("success: banner above 'Payment received'", () => {
    setup({ session_id: "cs_1", data: { state: "complete", payment_status: "paid", domain: "foo.com", amount_total: 4200, currency: "usd", mode: "payment", slug: "foo-com" } });
    assertBannerBefore(/Payment received/i);
  });

  it("unpaid: banner above 'Payment failed'", () => {
    setup({ session_id: "cs_1", data: { state: "complete", payment_status: "unpaid", slug: "foo-com" } });
    assertBannerBefore(/Payment failed/i);
  });

  it("expired: banner above 'Checkout expired'", () => {
    setup({ session_id: "cs_1", data: { state: "expired", slug: "foo-com" } });
    assertBannerBefore(/Checkout expired/i);
  });

  it("open: banner above 'Checkout not completed'", () => {
    setup({ session_id: "cs_1", data: { state: "open", slug: "foo-com" } });
    assertBannerBefore(/Checkout not completed/i);
  });

  it("network: banner above 'Couldn't verify payment'", () => {
    setup({ session_id: "cs_1", isError: true });
    assertBannerBefore(/Couldn't verify payment/i);
  });

  it("empty: banner above 'No checkout session'", () => {
    setup({});
    assertBannerBefore(/No checkout session/i);
  });

  it("loading: no banner is rendered", () => {
    setup({ session_id: "cs_1", isLoading: true });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: /Confirming payment/i })).toBeInTheDocument();
  });
});
