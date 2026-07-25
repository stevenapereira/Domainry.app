import { describe, it, expect, vi } from "vitest";
import { assertAdmin } from "@/lib/health.functions";

// Fake the "context" object that requireSupabaseAuth injects into every
// Auth-health server function. `has_role` is the RBAC gate the RPC returns.
function makeContext(isAdmin: boolean, userId = "user-regular") {
  const rpc = vi.fn(async (name: string, args: unknown) => {
    // The gate must call the RLS-backed has_role RPC with the caller's id
    // and the 'admin' role — anything else is a regression.
    expect(name).toBe("has_role");
    expect(args).toEqual({ _user_id: userId, _role: "admin" });
    return { data: isAdmin, error: null };
  });
  return {
    userId,
    claims: { email: `${userId}@example.com` },
    supabase: { rpc },
    _rpc: rpc,
  };
}

describe("Auth health server fn authorization gate", () => {
  it("throws Forbidden when a regular user invokes an Auth-health server fn", async () => {
    const ctx = makeContext(false);
    await expect(assertAdmin(ctx)).rejects.toThrow(/forbidden/i);
    expect(ctx._rpc).toHaveBeenCalledTimes(1);
  });

  it("permits an admin caller through the same gate", async () => {
    const ctx = makeContext(true, "user-admin");
    await expect(assertAdmin(ctx)).resolves.toBeUndefined();
    expect(ctx._rpc).toHaveBeenCalledTimes(1);
  });

  it("treats a null/undefined has_role response as non-admin (fail closed)", async () => {
    const ctx = {
      userId: "user-x",
      claims: {},
      supabase: {
        rpc: vi.fn(async () => ({ data: null, error: null })),
      },
    };
    await expect(assertAdmin(ctx)).rejects.toThrow(/forbidden/i);
  });
});
