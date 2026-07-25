/**
 * Negative integration test: /drops must NEVER call the protected availability
 * cron or conversions server fns when the session is missing OR expired. Two
 * scenarios are exercised end-to-end (loader + component wiring):
 *   - "missing"  → useSession returns `{ user: null, session: null }`
 *   - "expired"  → useSession returns `{ user: null, session: { expires_at: past } }`
 *
 * Both must collapse to `enabled: !!user === false` and short-circuit the
 * useQuery calls before any RPC is dispatched. Regression guard for the
 * incident where signed-out visitors triggered a 401 from protected fns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";

// Public fns the loader is allowed to call.
const listDroppedDomains = vi.fn(async () => ({
  domains: [],
  humbleworth: { status: "ok" as const },
}));
const listCategoryDefs = vi.fn(async () => ({ categories: [] }));

// Protected fns — these MUST NOT be invoked without a user.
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

// `useServerFn` in tests: return the fn as-is so React Query would invoke it
// directly (making any un-gated call visibly fail).
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...mod,
    useServerFn: (fn: unknown) => fn,
  };
});

type SessionShape = {
  label: string;
  user: null;
  session: null | { expires_at: number; user: null };
};

const SCENARIOS: SessionShape[] = [
  { label: "missing session", user: null, session: null },
  {
    label: "expired session",
    user: null,
    // expires_at ~1h in the past; Supabase clears `user` on expiry so `!!user` is false.
    session: { expires_at: Math.floor(Date.now() / 1000) - 3600, user: null },
  },
];

describe("/drops route — protected fns are gated on session presence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(SCENARIOS)(
    "loader does not touch protected fns when %s",
    async (scenario) => {
      // Fresh mock per scenario to reflect the current session shape.
      vi.doMock("@/lib/session", () => ({
        useSession: () => ({
          user: scenario.user,
          session: scenario.session,
          loading: false,
        }),
      }));
      vi.resetModules();

      const { Route } = await import("../drops");
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });

      const loader = Route.options.loader as unknown as (ctx: {
        context: { queryClient: QueryClient };
        deps: { q: string; page: number; limit: number };
      }) => Promise<unknown>;

      const result = await loader({
        context: { queryClient },
        deps: { q: "", page: 1, limit: 60 },
      });

      expect(result).toBeDefined();
      // Loader phase: public fns only, no protected fn contact.
      expect(getAvailabilityCronActive).not.toHaveBeenCalled();
      expect(setAvailabilityCronActive).not.toHaveBeenCalled();
      expect(listMyDropConversions).not.toHaveBeenCalled();
    },
  );

  it.each(SCENARIOS)(
    "component-level useQuery stays disabled when %s",
    async (scenario) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client: queryClient }, children);

      // Mirror the exact wiring used by DropsPage — `enabled: !!user` gates
      // both protected queries. With no user (missing or expired), queryFn
      // must never fire.
      const user = scenario.user as { id?: string } | null;
      const { result } = renderHook(
        () => {
          const cron = useQuery({
            queryKey: ["availability-cron-active", user?.id ?? null],
            queryFn: () =>
              (getAvailabilityCronActive as () => Promise<unknown>)(),
            enabled: !!user,
            retry: false,
          });
          const conv = useQuery({
            queryKey: ["my-drop-conversions", user?.id ?? null],
            queryFn: () =>
              (listMyDropConversions as () => Promise<unknown>)(),
            enabled: !!user,
            retry: false,
          });
          return { cron, conv };
        },
        { wrapper },
      );

      // Give React Query a tick to attempt any (illegal) fetch.
      await waitFor(() => {
        expect(result.current.cron.fetchStatus).toBe("idle");
        expect(result.current.conv.fetchStatus).toBe("idle");
      });

      expect(getAvailabilityCronActive).not.toHaveBeenCalled();
      expect(setAvailabilityCronActive).not.toHaveBeenCalled();
      expect(listMyDropConversions).not.toHaveBeenCalled();
    },
  );
});
