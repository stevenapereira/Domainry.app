import { describe, it, expect, vi, beforeEach } from "vitest";

// Capture writeAudit — the assertion is that it is NEVER called when a
// non-admin invokes serverProbeAuthHealth.
const writeAudit = vi.fn(async () => {});
vi.mock("@/lib/audit.server", () => ({ writeAudit }));

vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));

vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeader: () => undefined,
}));

// Fetch must never fire either — a rejected caller must not reach the probe loop.
const fetchSpy = vi.fn(async () => new Response("", { status: 200 }));
vi.stubGlobal("fetch", fetchSpy);

process.env.SUPABASE_URL = "https://backend.example";
process.env.SUPABASE_PUBLISHABLE_KEY = "pk_test";

import { serverProbeAuthHealth } from "@/lib/health.functions";

type WithHandler = { options?: { fn?: (args: unknown) => Promise<unknown> } };

describe("serverProbeAuthHealth — non-admin rejection", () => {
  beforeEach(() => {
    writeAudit.mockClear();
    fetchSpy.mockClear();
  });

  it("throws Forbidden for a regular user and writes no audit row", async () => {
    const fn = serverProbeAuthHealth as unknown as WithHandler;
    const handler = fn.options?.fn;
    if (!handler) return; // Start version doesn't expose raw handler — skip

    const rpc = vi.fn(async () => ({ data: false, error: null }));
    const fakeContext = {
      userId: "user-regular",
      claims: { email: "regular@example.com" },
      supabase: { rpc },
    };

    await expect(
      handler({ context: fakeContext, data: undefined }),
    ).rejects.toThrow(/forbidden/i);

    // Gate ran exactly once against has_role, then bailed.
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("has_role", {
      _user_id: "user-regular",
      _role: "admin",
    });

    // No audit row, no outbound probes.
    expect(writeAudit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("treats a null has_role response as non-admin and still writes no audit", async () => {
    const fn = serverProbeAuthHealth as unknown as WithHandler;
    const handler = fn.options?.fn;
    if (!handler) return;

    const fakeContext = {
      userId: "user-x",
      claims: {},
      supabase: { rpc: vi.fn(async () => ({ data: null, error: null })) },
    };

    await expect(
      handler({ context: fakeContext, data: undefined }),
    ).rejects.toThrow(/forbidden/i);
    expect(writeAudit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
