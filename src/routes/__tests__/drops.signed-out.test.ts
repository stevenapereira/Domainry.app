/**
 * Integration test: /drops must serve signed-out visitors (HTTP 200 equivalent
 * at the loader boundary) and must NOT invoke protected server functions during
 * the loader phase — those are gated behind `enabled: !!session` in the
 * component. If the loader ever calls a protected fn again, the route would
 * 401 for signed-out users (regression from the previous incident).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient } from "@tanstack/react-query";

// ---- Public server fns the loader is allowed to call --------------------
const listDroppedDomains = vi.fn(async () => ({
  domains: [],
  humbleworth: { status: "ok" as const },
}));
const listCategoryDefs = vi.fn(async () => ({ categories: [] }));

// ---- Protected server fns the loader MUST NOT touch ---------------------
const getAvailabilityCronActive = vi.fn(async () => {
  throw new Error("Unauthorized: No authorization header provided");
});
const setAvailabilityCronActive = vi.fn(async () => {
  throw new Error("Unauthorized: No authorization header provided");
});
const listMyDropConversions = vi.fn(async () => {
  throw new Error("Unauthorized: No authorization header provided");
});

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

// Session hook: force signed-out state so any un-gated protected query would
// fail the test by being called with a null user.
vi.mock("@/lib/session", () => ({
  useSession: () => ({ user: null, session: null, loading: false }),
}));

describe("/drops route — signed-out access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loader resolves for signed-out visitors and does not call protected fns", async () => {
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

    // Loader completed → route would return 200. No throw = pass.
    expect(result).toBeDefined();

    // Public fns were used.
    expect(listDroppedDomains).toHaveBeenCalledTimes(1);
    expect(listCategoryDefs).toHaveBeenCalledTimes(1);

    // Protected fns must not have been called during the loader phase.
    expect(getAvailabilityCronActive).not.toHaveBeenCalled();
    expect(setAvailabilityCronActive).not.toHaveBeenCalled();
    expect(listMyDropConversions).not.toHaveBeenCalled();
  });

  it("route defines an errorComponent and notFoundComponent", async () => {
    const { Route } = await import("../drops");
    expect(Route.options.errorComponent).toBeTypeOf("function");
    expect(Route.options.notFoundComponent).toBeTypeOf("function");
  });
});
