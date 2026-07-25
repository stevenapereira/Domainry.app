import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

// Mock TanStack Router so Link renders a plain <a> and createFileRoute is a noop.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children: ReactNode;
  }) => {
    const href = params
      ? Object.entries(params).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to)
      : to;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
  createFileRoute: () => () => ({}),
}));

// The route module imports these; the state components under test don't need them.
vi.mock("@/lib/payments.functions", () => ({ getCheckoutSessionStatus: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripeEnvironment: vi.fn(() => "sandbox") }));
vi.mock("@/components/site/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/site/SiteFooter", () => ({ SiteFooter: () => null }));
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: () => {}, isFetching: false }),
  queryOptions: (o: unknown) => o,
}));

import {
  EmptyState,
  ExpiredState,
  InlineBanner,
  NetworkErrorState,
  OpenState,
  SuccessState,
  UnpaidState,
  resolveState,
} from "@/routes/checkout.return";

function hrefFor(name: string) {
  return screen.getByRole("link", { name }).getAttribute("href");
}

describe("resolveState", () => {
  const base = { isLoading: false, isError: false, data: undefined };
  it("returns empty when no session_id", () => {
    expect(resolveState({ ...base })).toBe("empty");
  });
  it("returns loading while the query is loading", () => {
    expect(resolveState({ ...base, session_id: "cs_1", isLoading: true })).toBe("loading");
  });
  it("returns network when the query errors", () => {
    expect(resolveState({ ...base, session_id: "cs_1", isError: true })).toBe("network");
  });
  it("returns network when the server function returns an error payload", () => {
    expect(
      resolveState({ ...base, session_id: "cs_1", data: { error: "boom" } as never }),
    ).toBe("network");
  });
  it("returns success when complete and paid", () => {
    expect(
      resolveState({
        ...base,
        session_id: "cs_1",
        data: { state: "complete", payment_status: "paid" } as never,
      }),
    ).toBe("success");
  });
  it("returns unpaid when complete but unpaid", () => {
    expect(
      resolveState({
        ...base,
        session_id: "cs_1",
        data: { state: "complete", payment_status: "unpaid" } as never,
      }),
    ).toBe("unpaid");
  });
  it("returns expired and open passthroughs", () => {
    expect(
      resolveState({ ...base, session_id: "cs_1", data: { state: "expired" } as never }),
    ).toBe("expired");
    expect(
      resolveState({ ...base, session_id: "cs_1", data: { state: "open" } as never }),
    ).toBe("open");
  });
});

describe("InlineBanner", () => {
  it("renders nothing while loading", () => {
    const { container } = render(<InlineBanner state="loading" />);
    expect(container.firstChild).toBeNull();
  });
  it.each([
    ["success", "Payment confirmed"],
    ["unpaid", "Payment failed"],
    ["expired", "Checkout expired"],
    ["open", "Checkout cancelled"],
    ["network", "Verification issue"],
    ["empty", "Missing session"],
  ] as const)("shows the %s banner title", (state, title) => {
    render(<InlineBanner state={state} />);
    expect(screen.getByText(title)).toBeInTheDocument();
  });
});

describe("EmptyState", () => {
  it("renders headline, history CTA and browse CTA", () => {
    render(<EmptyState />);
    expect(screen.getByRole("heading", { name: /No checkout session/i })).toBeInTheDocument();
    expect(hrefFor("View history")).toBe("/history");
    expect(hrefFor("Keep browsing")).toBe("/browse");
  });
});

describe("NetworkErrorState", () => {
  it("renders default copy, retry button and history link", async () => {
    const onRetry = vi.fn();
    render(<NetworkErrorState onRetry={onRetry} pending={false} />);
    expect(screen.getByRole("heading", { name: /Couldn't verify payment/i })).toBeInTheDocument();
    expect(screen.getByText(/couldn't reach Stripe/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Retry check/i }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(hrefFor("Go to history")).toBe("/history");
  });
  it("renders a custom verification-error message and disables retry while pending", () => {
    render(<NetworkErrorState message="Invalid signature" onRetry={() => {}} pending />);
    expect(screen.getByText("Invalid signature")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry check/i })).toBeDisabled();
  });
});

describe("SuccessState", () => {
  it("renders payment-mode success with domain and formatted amount", () => {
    render(<SuccessState domain="foo.com" amount={4200} currency="usd" mode="payment" />);
    expect(screen.getByRole("heading", { name: /Payment received/i })).toBeInTheDocument();
    expect(screen.getByText("foo.com")).toBeInTheDocument();
    expect(screen.getByText(/\$42\.00/)).toBeInTheDocument();
    expect(hrefFor("View history")).toBe("/history");
    expect(hrefFor("Keep browsing")).toBe("/browse");
  });
  it("renders subscription-mode headline as Lease started", () => {
    render(<SuccessState domain="bar.io" amount={1000} currency="usd" mode="subscription" />);
    expect(screen.getByRole("heading", { name: /Lease started/i })).toBeInTheDocument();
  });
});

describe("ExpiredState", () => {
  it("links back to the listing plus history and browse", () => {
    render(<ExpiredState slug="foo-com" />);
    expect(screen.getByRole("heading", { name: /Checkout expired/i })).toBeInTheDocument();
    expect(hrefFor("Return to listing")).toBe("/domains/foo-com");
    expect(hrefFor("View history")).toBe("/history");
    expect(hrefFor("Keep browsing")).toBe("/browse");
  });
  it("omits the listing link when no slug is available", () => {
    render(<ExpiredState slug={null} />);
    expect(screen.queryByRole("link", { name: "Return to listing" })).toBeNull();
    expect(hrefFor("View history")).toBe("/history");
  });
});

describe("OpenState (abandoned)", () => {
  it("renders the abandoned headline with listing + history CTAs", () => {
    render(<OpenState slug="foo-com" />);
    expect(screen.getByRole("heading", { name: /Checkout not completed/i })).toBeInTheDocument();
    expect(hrefFor("Return to listing")).toBe("/domains/foo-com");
    expect(hrefFor("View history")).toBe("/history");
  });
});

describe("UnpaidState", () => {
  it("shows the failure headline, payment status, and Try again + history CTAs", () => {
    render(<UnpaidState slug="foo-com" paymentStatus="unpaid" />);
    expect(screen.getByRole("heading", { name: /Payment failed/i })).toBeInTheDocument();
    expect(screen.getByText("unpaid")).toBeInTheDocument();
    expect(hrefFor("Try again")).toBe("/domains/foo-com");
    expect(hrefFor("View history")).toBe("/history");
  });
  it("falls back to 'unknown' when Stripe did not report a status", () => {
    render(<UnpaidState slug={null} paymentStatus={null} />);
    expect(screen.getByText("unknown")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Try again" })).toBeNull();
  });
});
