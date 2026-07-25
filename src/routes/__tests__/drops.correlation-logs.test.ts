/**
 * Integration test: the /drops loader must emit structured logs that include
 * a `correlationId` for BOTH success and failure paths, and the failure log's
 * correlationId must match the one attached to the thrown error (so error
 * boundaries and log traces line up end-to-end).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { QueryClient } from "@tanstack/react-query";

const listDroppedDomains = vi.fn();
const listCategoryDefs = vi.fn(async () => ({ categories: [] }));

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
  getAvailabilityCronActive: vi.fn(),
  setAvailabilityCronActive: vi.fn(),
}));
vi.mock("@/lib/drop-conversions.functions", () => ({
  listMyDropConversions: vi.fn(),
}));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ user: null, session: null, loading: false }),
}));

type LoaderLine = { level: "info" | "error"; payload: Record<string, unknown> };

function collectLoaderLogs(): {
  lines: LoaderLine[];
  restore: () => void;
} {
  const lines: LoaderLine[] = [];
  const origLog = console.log;
  const origErr = console.error;
  const parse = (level: "info" | "error", args: unknown[]) => {
    const first = args[0];
    if (typeof first !== "string" || !first.startsWith("[loader] ")) return;
    try {
      const payload = JSON.parse(first.slice("[loader] ".length)) as Record<
        string,
        unknown
      >;
      lines.push({ level, payload });
    } catch {
      /* not our line */
    }
  };
  console.log = ((...args: unknown[]) => {
    parse("info", args);
  }) as typeof console.log;
  console.error = ((...args: unknown[]) => {
    parse("error", args);
  }) as typeof console.error;
  return {
    lines,
    restore: () => {
      console.log = origLog;
      console.error = origErr;
    },
  };
}

describe("/drops loader — correlationId in structured logs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("success path emits loader.start + loader.success with the same correlationId", async () => {
    listDroppedDomains.mockResolvedValueOnce({
      domains: [],
      humbleworth: { status: "ok" as const },
    });

    const { Route } = await import("../drops");
    const loader = Route.options.loader as unknown as (ctx: {
      context: { queryClient: QueryClient };
      deps: { q: string; page: number; limit: number };
    }) => Promise<{ correlationId?: string } & Record<string, unknown>>;

    const capture = collectLoaderLogs();
    try {
      const result = await loader({
        context: {
          queryClient: new QueryClient({
            defaultOptions: { queries: { retry: false } },
          }),
        },
        deps: { q: "", page: 1, limit: 60 },
      });

      const dropsLines = capture.lines.filter(
        (l) => l.payload.route === "/drops",
      );
      const start = dropsLines.find((l) => l.payload.event === "loader.start");
      const success = dropsLines.find(
        (l) => l.payload.event === "loader.success",
      );

      expect(start, "loader.start must be logged").toBeDefined();
      expect(success, "loader.success must be logged").toBeDefined();
      expect(typeof start!.payload.correlationId).toBe("string");
      expect((start!.payload.correlationId as string).length).toBeGreaterThan(
        0,
      );
      // Same correlationId across the request lifecycle.
      expect(success!.payload.correlationId).toBe(start!.payload.correlationId);
      // And propagated onto the returned loader payload.
      expect(result.correlationId).toBe(start!.payload.correlationId);
    } finally {
      capture.restore();
    }
  });

  it("failure path emits loader.failure with correlationId matching the thrown error", async () => {
    const boom = new Error("upstream drops feed unavailable");
    listDroppedDomains.mockImplementationOnce(async () => {
      throw boom;
    });

    const { Route } = await import("../drops");
    const loader = Route.options.loader as unknown as (ctx: {
      context: { queryClient: QueryClient };
      deps: { q: string; page: number; limit: number };
    }) => Promise<unknown>;

    const capture = collectLoaderLogs();
    let thrown: (Error & { correlationId?: string }) | undefined;
    try {
      try {
        await loader({
          context: {
            queryClient: new QueryClient({
              defaultOptions: { queries: { retry: false } },
            }),
          },
          deps: { q: "", page: 1, limit: 60 },
        });
      } catch (err) {
        thrown = err as Error & { correlationId?: string };
      }

      expect(thrown, "loader must rethrow").toBeDefined();
      expect(typeof thrown!.correlationId).toBe("string");

      const dropsLines = capture.lines.filter(
        (l) => l.payload.route === "/drops",
      );
      const failure = dropsLines.find(
        (l) => l.payload.event === "loader.failure",
      );

      expect(failure, "loader.failure must be logged").toBeDefined();
      expect(failure!.level).toBe("error");
      expect(failure!.payload.correlationId).toBe(thrown!.correlationId);
      // Duration and serialized error are part of the failure contract.
      expect(typeof failure!.payload.durationMs).toBe("number");
      expect(failure!.payload.error).toBeDefined();
    } finally {
      capture.restore();
    }
  });
});
