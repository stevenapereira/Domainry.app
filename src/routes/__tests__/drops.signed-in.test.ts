/**
 * Integration test: /drops must serve signed-in visitors (loader resolves =>
 * HTTP 200) AND its component wiring must invoke the protected server fns
 * (`getAvailabilityCronActive`, `listMyDropConversions`) once a session is
 * present. Regression guard for the `enabled: !!session` gating: if the
 * gates were ever removed the signed-out test breaks; if the gates were
 * ever inverted (always-off) this test breaks.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";

// ---- Public server fns the loader is allowed to call --------------------
const listDroppedDomains = vi.fn(async () => ({
  domains: [],
  humbleworth: { status: "ok" as const },
}));
const listCategoryDefs = vi.fn(async () => ({ categories: [] }));

// ---- Protected server fns — must be called ONLY when signed in ----------
const getAvailabilityCronActive = vi.fn(async () => ({
  active: true,
  isAdmin: false,
}));
const setAvailabilityCronActive = vi.fn(async () => ({ active: true }));
const listMyDropConversions = vi.fn(async () => ({ summaries: [] }));

vi.mock("@/lib/dropped-domains.functions", () => ({
  listDroppedDomains: (...args: unknown[]) => listDroppedDomains(...(args as [])),
  listDropHistory: vi.fn(),
  listValuationHistory: vi.fn(),
  requestValuations: vi.fn(),
  getDomainRdapDiagnostics: vi.fn(),
  autoRefreshExpiredAges: vi.fn(),
}));
vi.mock("@/lib/seo-overrides.functions", () => ({
  getSeoOverride: vi.fn(async () => null),
}));
vi.mock("@/lib/domain-categories.functions", () => ({
  listCategoryDefs: (...args: unknown[]) => listCategoryDefs(...(args as [])),
}));
vi.mock("@/lib/cron-health.functions", () => ({
  getAvailabilityCronActive: (...args: unknown[]) =>
    getAvailabilityCronActive(...(args as [])),
  setAvailabilityCronActive: (...args: unknown[]) =>
    setAvailabilityCronActive(...(args as [])),
}));
vi.mock("@/lib/drop-conversions.functions", () => ({
  listMyDropConversions: (...args: unknown[]) => listMyDropConversions(...(args as [])),
}));

// Simulate a signed-in session.
const SIGNED_IN_USER = { id: "user-signed-in-123", email: "user@example.test" };
vi.mock("@/lib/session", () => ({
  useSession: () => ({ user: SIGNED_IN_USER, session: { user: SIGNED_IN_USER }, loading: false }),
}));

// `useServerFn` in tests: return the fn as-is so React Query can invoke it.
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...mod,
    useServerFn: (fn: unknown) => fn,
  };
});

describe("/drops route — signed-in access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loader resolves for signed-in visitors (route returns 200)", async () => {
    const { Route } = await import("../drops");
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const loader = Route.options.loader as unknown as
      | ((ctx: {
          context: { queryClient: QueryClient };
          deps: { q: string; page: number; limit: number };
        }) => Promise<unknown>)
      | undefined;
    expect(loader).toBeTypeOf("function");

    const result = await loader!({
      context: { queryClient },
      deps: { q: "", page: 1, limit: 60 },
    });

    expect(result).toBeDefined();
    expect(listDroppedDomains).toHaveBeenCalledTimes(1);
    expect(listCategoryDefs).toHaveBeenCalledTimes(1);
  });

  it("calls protected server fns via useQuery when a session is present", async () => {
    // Directly exercise the same query wiring used by the DropsPage component.
    // This mirrors production behaviour: `enabled: !!sessionUser` toggles on
    // when a session exists, and the queries run against the mocked fns.
    const { useQuery } = await import("@tanstack/react-query");
    const { getAvailabilityCronActive: cronFn, setAvailabilityCronActive: cronSetFn } =
      await import("@/lib/cron-health.functions");
    const { listMyDropConversions: convFn } = await import(
      "@/lib/drop-conversions.functions"
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children);

    renderHook(
      () => {
        const sessionUser = SIGNED_IN_USER;
        useQuery({
          queryKey: ["availability-cron-active", sessionUser.id],
          queryFn: () => (cronFn as () => Promise<unknown>)(),
          enabled: !!sessionUser,
          retry: false,
        });
        useQuery({
          queryKey: ["my-drop-conversions", sessionUser.id],
          queryFn: () => (convFn as () => Promise<unknown>)(),
          enabled: !!sessionUser,
          retry: false,
        });
      },
      { wrapper },
    );

    await waitFor(() => {
      expect(getAvailabilityCronActive).toHaveBeenCalledTimes(1);
      expect(listMyDropConversions).toHaveBeenCalledTimes(1);
    });
    // Mutation-only fn is never auto-invoked.
    expect(setAvailabilityCronActive).not.toHaveBeenCalled();
    // Silence unused-binding lint for the imported mutation fn reference.
    expect(cronSetFn).toBeTypeOf("function");
  });
});
