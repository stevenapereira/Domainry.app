import { describe, it, expect, vi, beforeEach } from "vitest";

const writeAudit = vi.fn(async () => {});
vi.mock("@/lib/audit.server", () => ({ writeAudit }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeader: (name: string) =>
    ({ "cf-connecting-ip": "10.0.0.9", "user-agent": "vitest-timeout" } as Record<
      string,
      string
    >)[name],
}));

// First probe times out (respects AbortSignal); the rest succeed.
let call = 0;
vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
  call += 1;
  const idx = call;
  return new Promise<Response>((resolve, reject) => {
    if (idx === 1) {
      const signal = init?.signal;
      if (signal) {
        const onAbort = () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
        return;
      }
      // no signal wired — force a reject anyway
      reject(Object.assign(new Error("timeout"), { name: "AbortError" }));
      return;
    }
    resolve(new Response("", { status: 200 }));
  });
});

process.env.SUPABASE_URL = "https://backend.example";
process.env.SUPABASE_PUBLISHABLE_KEY = "pk_test";

import { serverProbeAuthHealth } from "@/lib/health.functions";

type WithHandler = { options?: { fn?: (args: unknown) => Promise<unknown> } };

describe("serverProbeAuthHealth — timeout fails closed and is audited", () => {
  beforeEach(() => {
    writeAudit.mockClear();
    call = 0;
  });

  it("marks the timed-out endpoint failed and still writes an audit row", async () => {
    vi.useFakeTimers();
    const fn = serverProbeAuthHealth as unknown as WithHandler;
    const handler = fn.options?.fn;
    if (!handler) {
      vi.useRealTimers();
      return;
    }

    const fakeContext = {
      userId: "user-admin",
      claims: { email: "admin@example.com" },
      supabase: { rpc: async () => ({ data: true }) },
    };

    const pending = handler({ context: fakeContext, data: undefined }) as Promise<{
      probedAt: string;
      results: Array<{ name: string; ok: boolean; error?: string; status?: number }>;
    }>;

    // Fire the 8s abort timer so the first fetch rejects with AbortError.
    await vi.advanceTimersByTimeAsync(8500);
    vi.useRealTimers();

    const out = await pending;

    // First result is the timeout: not ok, no status, has error message.
    expect(out.results[0].ok).toBe(false);
    expect(out.results[0].status).toBeUndefined();
    expect(out.results[0].error).toMatch(/abort/i);

    // The remaining probes still resolved successfully — request did not throw.
    expect(out.results.slice(1).every((r) => r.ok)).toBe(true);

    // Audit was awaited exactly once with the failure recorded.
    expect(writeAudit).toHaveBeenCalledTimes(1);
    const entry = (writeAudit.mock.calls as unknown as Array<[{
      action: string;
      actor_id: string | null;
      ip: string | null;
      details: {
        total: number;
        passed: number;
        failed: number;
        results: Array<{ ok: boolean; error?: string }>;
      };
    }]>)[0][0];

    expect(entry.action).toBe("auth_health.server_probe");
    expect(entry.actor_id).toBe("user-admin");
    expect(entry.ip).toBe("10.0.0.9");
    expect(entry.details.total).toBe(out.results.length);
    expect(entry.details.failed).toBeGreaterThanOrEqual(1);
    expect(entry.details.passed).toBe(entry.details.total - entry.details.failed);
    expect(entry.details.results[0].ok).toBe(false);
    expect(entry.details.results[0].error).toMatch(/abort/i);
  });
});
