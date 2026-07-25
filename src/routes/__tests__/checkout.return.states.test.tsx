import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";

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
  type ResolvedState,
} from "@/routes/checkout.return";

function bannerFor(state: ResolvedState) {
  render(<InlineBanner state={state} />);
  return screen.getByRole("alert");
}

function hrefsInside(container: HTMLElement) {
  return Array.from(container.querySelectorAll("a")).map((a) => ({
    label: a.textContent?.trim(),
    href: a.getAttribute("href"),
  }));
}

describe("InlineBanner variant + copy per state", () => {
  it.each([
    ["success", "default", "Payment confirmed", /transfer thread is open/i],
    ["expired", "default", "Checkout expired", /timed out before payment/i],
    ["open", "default", "Checkout cancelled", /closed before payment/i],
    ["unpaid", "destructive", "Payment failed", /reported the payment as unpaid/i],
    ["network", "destructive", "Verification issue", /couldn't reach Stripe/i],
    ["empty", "destructive", "Missing session", /No checkout reference/i],
  ] as const)("%s → %s variant, correct title + body", (state, variant, title, bodyMatcher) => {
    const alert = bannerFor(state);
    // Variant is encoded in class list — destructive adds text-destructive.
    if (variant === "destructive") {
      expect(alert.className).toMatch(/text-destructive/);
    } else {
      expect(alert.className).not.toMatch(/text-destructive/);
    }
    expect(within(alert).getByText(title)).toBeInTheDocument();
    expect(within(alert).getByText(bodyMatcher)).toBeInTheDocument();
  });
});

describe("Full state render: banner + headline + every CTA", () => {
  it("empty: destructive banner + Missing session + View history + Keep browsing", () => {
    const { container } = render(
      <>
        <InlineBanner state="empty" />
        <EmptyState />
      </>,
    );
    expect(screen.getByRole("alert").className).toMatch(/text-destructive/);
    expect(screen.getByRole("heading", { level: 1, name: /No checkout session/i })).toBeInTheDocument();
    const links = hrefsInside(container);
    expect(links).toEqual(
      expect.arrayContaining([
        { label: "View history", href: "/history" },
        { label: "Keep browsing", href: "/browse" },
      ]),
    );
  });

  it("network: destructive banner + Couldn't verify headline + Retry + Go to history", () => {
    const { container } = render(
      <>
        <InlineBanner state="network" />
        <NetworkErrorState onRetry={() => {}} pending={false} />
      </>,
    );
    expect(screen.getByRole("alert").className).toMatch(/text-destructive/);
    expect(screen.getByRole("heading", { level: 1, name: /Couldn't verify payment/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry check/i })).toBeInTheDocument();
    expect(hrefsInside(container)).toEqual(
      expect.arrayContaining([{ label: "Go to history", href: "/history" }]),
    );
  });

  it("network with server-provided message overrides the default body", () => {
    render(<NetworkErrorState message="Invalid signature" onRetry={() => {}} pending={false} />);
    expect(screen.getByText("Invalid signature")).toBeInTheDocument();
  });

  it("success (payment): default banner + Payment received + View history + Keep browsing", () => {
    const { container } = render(
      <>
        <InlineBanner state="success" />
        <SuccessState domain="foo.com" amount={4200} currency="usd" mode="payment" />
      </>,
    );
    expect(screen.getByRole("alert").className).not.toMatch(/text-destructive/);
    expect(screen.getByRole("heading", { level: 1, name: /Payment received/i })).toBeInTheDocument();
    expect(screen.getByText("foo.com")).toBeInTheDocument();
    expect(screen.getByText(/\$42\.00/)).toBeInTheDocument();
    expect(hrefsInside(container)).toEqual([
      { label: "View history", href: "/history" },
      { label: "Keep browsing", href: "/browse" },
    ]);
  });

  it("success (subscription): headline switches to Lease started", () => {
    render(
      <>
        <InlineBanner state="success" />
        <SuccessState domain="bar.io" amount={1000} currency="usd" mode="subscription" />
      </>,
    );
    expect(screen.getByRole("heading", { level: 1, name: /Lease started/i })).toBeInTheDocument();
  });

  it("expired with slug: default banner + Return to listing + View history + Keep browsing", () => {
    const { container } = render(
      <>
        <InlineBanner state="expired" />
        <ExpiredState slug="foo-com" />
      </>,
    );
    expect(screen.getByRole("alert").className).not.toMatch(/text-destructive/);
    expect(screen.getByRole("heading", { level: 1, name: /Checkout expired/i })).toBeInTheDocument();
    expect(hrefsInside(container)).toEqual([
      { label: "Return to listing", href: "/domains/foo-com" },
      { label: "View history", href: "/history" },
      { label: "Keep browsing", href: "/browse" },
    ]);
  });

  it("expired without slug: primary CTA is omitted, history + browse remain", () => {
    const { container } = render(<ExpiredState slug={null} />);
    const labels = hrefsInside(container).map((l) => l.label);
    expect(labels).not.toContain("Return to listing");
    expect(labels).toEqual(expect.arrayContaining(["View history", "Keep browsing"]));
  });

  it("open (abandoned): default banner + Checkout not completed + listing CTAs", () => {
    const { container } = render(
      <>
        <InlineBanner state="open" />
        <OpenState slug="foo-com" />
      </>,
    );
    expect(screen.getByRole("alert").className).not.toMatch(/text-destructive/);
    expect(within(screen.getByRole("alert")).getByText(/Checkout cancelled/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: /Checkout not completed/i })).toBeInTheDocument();
    expect(hrefsInside(container)).toEqual([
      { label: "Return to listing", href: "/domains/foo-com" },
      { label: "View history", href: "/history" },
      { label: "Keep browsing", href: "/browse" },
    ]);
  });

  it("unpaid with slug: destructive banner + Payment failed headline + Try again + history", () => {
    const { container } = render(
      <>
        <InlineBanner state="unpaid" />
        <UnpaidState slug="foo-com" paymentStatus="unpaid" />
      </>,
    );
    expect(screen.getByRole("alert").className).toMatch(/text-destructive/);
    expect(screen.getByRole("heading", { level: 1, name: /Payment failed/i })).toBeInTheDocument();
    expect(screen.getByText("unpaid")).toBeInTheDocument();
    expect(hrefsInside(container)).toEqual([
      { label: "Try again", href: "/domains/foo-com" },
      { label: "View history", href: "/history" },
      { label: "Keep browsing", href: "/browse" },
    ]);
  });

  it("unpaid without slug renders 'unknown' status and omits Try again", () => {
    const { container } = render(<UnpaidState slug={null} paymentStatus={null} />);
    expect(screen.getByText("unknown")).toBeInTheDocument();
    const labels = hrefsInside(container).map((l) => l.label);
    expect(labels).not.toContain("Try again");
    expect(labels).toEqual(expect.arrayContaining(["View history", "Keep browsing"]));
  });
});
