/**
 * Integration test: when the /drops loader throws, the route's errorComponent
 * (DropsErrorPage) must render a friendly failure state that includes:
 *   - the "Try again" retry button,
 *   - the propagated correlation ID reference for support handoff.
 *
 * Regression guard for the observability contract in `instrumentLoader`: the
 * loader attaches `correlationId` to thrown errors so the error page can show
 * it. If that plumbing breaks, the reference block disappears and this test
 * fails.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// ---- Server fn mocks: force the loader to throw --------------------------
const BOOM = new Error("upstream drops feed unavailable");
const listDroppedDomains = vi.fn(async () => {
  throw BOOM;
});
const listCategoryDefs = vi.fn(async () => ({ categories: [] }));

vi.mock("@/lib/dropped-domains.functions", () => ({
  listDroppedDomains: (...args: unknown[]) => listDroppedDomains(...(args as [])),
  listDropHistory: vi.fn(),
  listValuationHistory: vi.fn(),
  requestValuations: vi.fn(),
  getDomainRdapDiagnostics: vi.fn(),
  autoRefreshExpiredAges: vi.fn(),
}));
vi.mock("@/lib/domain-categories.functions", () => ({
  listCategoryDefs: (...args: unknown[]) => listCategoryDefs(...(args as [])),
}));
vi.mock("@/lib/cron-health.functions", () => ({
  getAvailabilityCronActive: vi.fn(),
  setAvailabilityCronActive: vi.fn(),
}));
vi.mock("@/lib/drop-conversions.functions", () => ({
  listMyDropConversions: vi.fn(),
}));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ user: null, session: null, loading: false }),
}));

// Header pulls in auth/router providers we don't want to stand up here.
vi.mock("@/components/site/SiteHeader", () => ({
  SiteHeader: () => React.createElement("div", { "data-testid": "site-header" }),
}));

// Minimal router surface: DropsErrorPage only needs `useRouter().invalidate`
// and a `Link` renderer. Everything else on the module is passed through.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...mod,
    useRouter: () => ({ invalidate: vi.fn(async () => {}) }),
    Link: ({
      children,
      to,
      ...rest
    }: React.PropsWithChildren<{ to?: string } & Record<string, unknown>>) =>
      React.createElement(
        "a",
        { href: typeof to === "string" ? to : "#", ...rest },
        children,
      ),
  };
});

describe("/drops route — loader failure surfaces error page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
  });

  it("loader throws when the drops feed is unavailable", async () => {
    const { Route } = await import("../drops");
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const loader = Route.options.loader as unknown as (ctx: {
      context: { queryClient: QueryClient };
      deps: { q: string; page: number; limit: number };
    }) => Promise<unknown>;

    await expect(
      loader({
        context: { queryClient },
        deps: { q: "", page: 1, limit: 60 },
      }),
    ).rejects.toThrow();

    // instrumentLoader must decorate the thrown error with a correlationId so
    // the error page can surface it as the support reference.
    try {
      await loader({
        context: { queryClient: new QueryClient() },
        deps: { q: "", page: 1, limit: 60 },
      });
    } catch (err) {
      const decorated = err as Error & { correlationId?: string };
      expect(decorated.correlationId).toMatch(
        /^[0-9a-f-]{16,}$/i,
      );
    }
  });

  it("error page shows the retry button and correlation reference", async () => {
    const { Route } = await import("../drops");
    const ErrorComponent = Route.options.errorComponent as (props: {
      error: Error;
      reset: () => void;
      info?: unknown;
    }) => React.ReactElement;
    expect(ErrorComponent).toBeTypeOf("function");

    const err = Object.assign(new Error("upstream drops feed unavailable"), {
      correlationId: "test-correlation-abcdef123456",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(ErrorComponent, { error: err, reset: () => {} }),
      ),
    );

    // Retry button rendered and enabled on first render (no cooldown yet).
    const retry = screen.getByRole("button", { name: /try again/i });
    expect(retry).toBeInTheDocument();
    expect(retry).not.toBeDisabled();

    // Correlation reference is surfaced verbatim for support handoff.
    expect(screen.getAllByText(/reference/i).length).toBeGreaterThan(0);
    expect(
      screen.getByText("test-correlation-abcdef123456"),
    ).toBeInTheDocument();

    // Error message is echoed so users can quote it.
    expect(
      screen.getByText(/upstream drops feed unavailable/i),
    ).toBeInTheDocument();

    // Home fallback link is present.
    expect(
      screen.getByRole("link", { name: /back home/i }),
    ).toBeInTheDocument();
  });
});
