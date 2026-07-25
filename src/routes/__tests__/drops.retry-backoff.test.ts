/**
 * UI test: /drops error page exponential backoff.
 *
 * Guards the retry contract exposed to users:
 *   - Each failed retry doubles the cooldown: 2s → 4s → 8s (capped at 30s).
 *   - The button is disabled while the cooldown is counting down.
 *   - The label reflects the live remaining seconds ("Try again in Ns").
 *   - The label reverts to "Try again" once the cooldown elapses.
 *
 * Regression guard for the delay math in DropsErrorPage#handleRetry
 * (`Math.min(30_000, 2_000 * 2 ** (attempt - 1))`) and the 250ms tick
 * interval driving the countdown label.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, cleanup, act, fireEvent } from "@testing-library/react";
import React from "react";

vi.mock("@/lib/dropped-domains.functions", () => ({
  listDroppedDomains: vi.fn(),
  listDropHistory: vi.fn(),
  listValuationHistory: vi.fn(),
  requestValuations: vi.fn(),
  getDomainRdapDiagnostics: vi.fn(),
  autoRefreshExpiredAges: vi.fn(),
}));
vi.mock("@/lib/domain-categories.functions", () => ({
  listCategoryDefs: vi.fn(),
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
vi.mock("@/components/site/SiteHeader", () => ({
  SiteHeader: () => React.createElement("div", { "data-testid": "site-header" }),
}));

// invalidate always rejects → forces the cooldown branch on every retry.
const invalidate = vi.fn(async () => {
  throw new Error("still down");
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...mod,
    useRouter: () => ({ invalidate }),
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

// handleRetry re-throws after logging; the resulting rejected promise from the
// onClick handler surfaces as an unhandledrejection. Swallow it here — the
// assertions cover the UI contract, and the rejection is expected.
const swallow = (e: PromiseRejectionEvent) => e.preventDefault();
const swallowProcess = (_reason: unknown) => {
  /* handleRetry rethrows after logging → expected in this test */
};

describe("/drops error page — exponential backoff timing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
    vi.useFakeTimers({ shouldAdvanceTime: false });
    window.addEventListener("unhandledrejection", swallow);
    process.on("unhandledRejection", swallowProcess);
  });
  afterEach(() => {
    window.removeEventListener("unhandledrejection", swallow);
    process.off("unhandledRejection", swallowProcess);
    vi.useRealTimers();
  });


  async function clickRetryAndSettle(button: HTMLElement) {
    await act(async () => {
      fireEvent.click(button);
      // Flush the microtask queue so the awaited invalidate rejection lands
      // and the finally block writes cooldownUntil/attempts state.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("doubles cooldown on each failure (2s → 4s → 8s) with live countdown", async () => {
    const { Route } = await import("../drops");
    const ErrorComponent = Route.options.errorComponent as (props: {
      error: Error;
      reset: () => void;
    }) => React.ReactElement;

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(ErrorComponent, {
          error: Object.assign(new Error("boom"), { correlationId: "cid" }),
          reset: () => {},
        }),
      ),
    );

    // Initial state: enabled, plain "Try again".
    let btn = screen.getByRole("button", { name: /try again/i });
    expect(btn).not.toBeDisabled();

    // --- Attempt 1: expect a 2s cooldown -----------------------------------
    await clickRetryAndSettle(btn);
    btn = screen.getByRole("button", { name: /try again in 2s/i });
    expect(btn).toBeDisabled();

    // Halfway through the cooldown the label still rounds up to "1s" (ceil).
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(
      screen.getByRole("button", { name: /try again in 1s/i }),
    ).toBeDisabled();

    // Cooldown fully elapses → button re-enables and label resets.
    await act(async () => {
      vi.advanceTimersByTime(1100);
    });
    btn = screen.getByRole("button", { name: /^try again$/i });
    expect(btn).not.toBeDisabled();

    // --- Attempt 2: expect a 4s cooldown -----------------------------------
    await clickRetryAndSettle(btn);
    expect(
      screen.getByRole("button", { name: /try again in 4s/i }),
    ).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(4100);
    });
    btn = screen.getByRole("button", { name: /^try again$/i });
    expect(btn).not.toBeDisabled();

    // --- Attempt 3: expect an 8s cooldown ----------------------------------
    await clickRetryAndSettle(btn);
    expect(
      screen.getByRole("button", { name: /try again in 8s/i }),
    ).toBeDisabled();

    // Countdown ticks down every 250ms; after 5s remaining should read 3s.
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(
      screen.getByRole("button", { name: /try again in 3s/i }),
    ).toBeDisabled();

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });
    expect(
      screen.getByRole("button", { name: /^try again$/i }),
    ).not.toBeDisabled();

    // Sanity: three retries were attempted.
    expect(invalidate).toHaveBeenCalledTimes(3);
  });
});
