/**
 * Behavioral coverage for `requireAdmin` audit-log side effects.
 *
 * Exercises the internal `guard()` used by both `requireAdmin` and
 * `requireAdminOrAuditor` (exposed via `__test__`) to confirm:
 *   1. CSRF mismatches (bad Origin/Referer/Sec-Fetch-Site/missing headers)
 *      write an `admin.blocked_csrf` security audit entry containing the
 *      offending request metadata AND a correlation ID.
 *   2. Role denials write an `admin.blocked_forbidden` security audit entry
 *      with the same request metadata + correlation ID.
 *   3. Existing correlation-id headers are propagated; otherwise a fresh
 *      UUID-shaped ID is minted.
 *   4. Thrown errors surface the correlation ID (`[cid=...]`) so callers
 *      can cross-reference client → logs → audit.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AuditEntry } from "@/lib/audit.server";

// Capture writeAudit calls.
const writeAuditMock = vi.fn(async (_entry: AuditEntry): Promise<void> => {});
vi.mock("@/lib/audit.server", () => ({ writeAudit: writeAuditMock }));

// Control the request seen by getRequest().
let currentRequest: Request | null = null;
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => currentRequest,
}));

// Import AFTER mocks are registered.
import { guard } from "@/lib/require-admin.server";


type SupabaseStub = {
  rpc: (
    fn: "has_role",
    args: { _user_id: string; _role: "admin" | "auditor" },
  ) => Promise<{ data: unknown; error: unknown }>;
};

function stubSupabase(map: { admin?: boolean; auditor?: boolean; error?: unknown }): SupabaseStub {
  return {
    rpc: async (_fn, args) => {
      if (map.error) return { data: null, error: map.error };
      const data =
        args._role === "admin" ? Boolean(map.admin) : Boolean(map.auditor);
      return { data, error: null };
    },
  };
}

function mkRequest(
  method: string,
  headers: Record<string, string>,
  url = "https://app.example.com/_serverFn/doThing",
): Request {
  return new Request(url, { method, headers });
}

beforeEach(() => {
  writeAuditMock.mockClear();
  currentRequest = null;
});

describe("guard() — CSRF header mismatches", () => {
  const csrfCases: Array<{
    name: string;
    headers: Record<string, string>;
    method: string;
    reasonMatch: RegExp;
  }> = [
    {
      name: "cross-site Sec-Fetch-Site",
      method: "POST",
      headers: {
        host: "app.example.com",
        origin: "https://app.example.com",
        "sec-fetch-site": "cross-site",
        "user-agent": "atk/1.0",
        "x-forwarded-for": "203.0.113.7, 10.0.0.1",
      },
      reasonMatch: /cross-site/i,
    },
    {
      name: "sec-fetch-site: none (address bar)",
      method: "POST",
      headers: {
        host: "app.example.com",
        origin: "https://app.example.com",
        "sec-fetch-site": "none",
      },
      reasonMatch: /cross-site/i,
    },
    {
      name: "mismatched Origin",
      method: "POST",
      headers: {
        host: "app.example.com",
        origin: "https://evil.example.com",
      },
      reasonMatch: /origin mismatch/i,
    },
    {
      name: "invalid Origin",
      method: "PATCH",
      headers: { host: "app.example.com", origin: "not-a-url" },
      reasonMatch: /invalid origin/i,
    },
    {
      name: "mismatched Referer when Origin absent",
      method: "DELETE",
      headers: {
        host: "app.example.com",
        referer: "https://evil.example.com/x",
      },
      reasonMatch: /referer mismatch/i,
    },
    {
      name: "invalid Referer when Origin absent",
      method: "PUT",
      headers: { host: "app.example.com", referer: "not-a-url" },
      reasonMatch: /invalid referer/i,
    },
    {
      name: "missing both Origin and Referer",
      method: "POST",
      headers: { host: "app.example.com" },
      reasonMatch: /missing origin\/referer/i,
    },
    {
      name: "missing Host header",
      method: "POST",
      headers: { origin: "https://app.example.com" },
      reasonMatch: /missing host/i,
    },
  ];

  it.each(csrfCases)(
    "writes admin.blocked_csrf audit entry for $name",
    async ({ method, headers, reasonMatch }) => {
      currentRequest = mkRequest(method, headers);
      const ctx = {
        supabase: stubSupabase({ admin: true }),
        userId: "user-abc",
        claims: { email: "u@example.com" },
      };

      await expect(guard(ctx, false)).rejects.toThrow(/\[cid=[^\]]+\]/);

      expect(writeAuditMock).toHaveBeenCalledTimes(1);
      const entry = writeAuditMock.mock.calls[0]![0]!;
      expect(entry.category).toBe("security");
      expect(entry.action).toBe("admin.blocked_csrf");
      expect(entry.actor_id).toBe("user-abc");
      expect(entry.actor_email).toBe("u@example.com");
      expect(entry.target_type).toBe("admin_endpoint");
      expect(entry.target_id).toBe("/_serverFn/doThing");
      expect(entry.user_agent).toBe(headers["user-agent"] ?? null);
      if (headers["x-forwarded-for"]) {
        // First IP in XFF, trimmed.
        expect(entry.ip).toBe("203.0.113.7");
      }

      const d = entry.details as Record<string, unknown>;
      expect(d.reason).toMatch(reasonMatch);
      expect(d.method).toBe(method);
      expect(d.path).toBe("/_serverFn/doThing");
      expect(d.sec_fetch_site).toBe(headers["sec-fetch-site"] ?? null);
      expect(d.origin).toBe(headers.origin ?? null);
      expect(d.referer).toBe(headers.referer ?? null);
      expect(d.host).toBe(headers.host ?? null);
      expect(typeof d.correlation_id).toBe("string");
      expect((d.correlation_id as string).length).toBeGreaterThan(0);
    },
  );

  it("propagates an incoming x-correlation-id header into the audit entry and error", async () => {
    currentRequest = mkRequest("POST", {
      host: "app.example.com",
      origin: "https://evil.example.com",
      "x-correlation-id": "trace-abc-123",
    });
    const ctx = {
      supabase: stubSupabase({ admin: true }),
      userId: "user-abc",
      claims: null,
    };

    await expect(guard(ctx, false)).rejects.toThrow(/\[cid=trace-abc-123\]/);
    const entry = writeAuditMock.mock.calls[0]![0]!;
    expect((entry.details as { correlation_id: string }).correlation_id).toBe(
      "trace-abc-123",
    );
  });

  it("falls back to x-request-id / cf-ray if x-correlation-id absent", async () => {
    currentRequest = mkRequest("POST", {
      host: "app.example.com",
      origin: "https://evil.example.com",
      "x-request-id": "req-xyz-9",
    });
    await expect(
      guard(
        { supabase: stubSupabase({ admin: true }), userId: "u", claims: null },
        false,
      ),
    ).rejects.toThrow(/\[cid=req-xyz-9\]/);
  });
});

describe("guard() — role denials", () => {
  const goodHeaders = {
    host: "app.example.com",
    origin: "https://app.example.com",
    "sec-fetch-site": "same-origin",
    "user-agent": "browser/1",
  };

  it("writes admin.blocked_forbidden when caller lacks admin role", async () => {
    currentRequest = mkRequest("POST", goodHeaders);
    const ctx = {
      supabase: stubSupabase({ admin: false }),
      userId: "user-nope",
      claims: { email: "nope@example.com" },
    };

    await expect(guard(ctx, false)).rejects.toThrow(/Forbidden \[cid=/);

    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    const entry = writeAuditMock.mock.calls[0]![0]!;
    expect(entry.category).toBe("security");
    expect(entry.action).toBe("admin.blocked_forbidden");
    expect(entry.actor_id).toBe("user-nope");
    expect(entry.actor_email).toBe("nope@example.com");
    expect(entry.target_type).toBe("admin_endpoint");
    expect(entry.target_id).toBe("/_serverFn/doThing");

    const d = entry.details as Record<string, unknown>;
    expect(d.reason).toBe("not admin");
    expect(d.method).toBe("POST");
    expect(d.path).toBe("/_serverFn/doThing");
    expect(d.sec_fetch_site).toBe("same-origin");
    expect(d.origin).toBe("https://app.example.com");
    expect(d.host).toBe("app.example.com");
    expect(typeof d.correlation_id).toBe("string");
  });

  it("writes admin.blocked_forbidden with 'not admin or auditor' when auditor path also fails", async () => {
    currentRequest = mkRequest("POST", goodHeaders);
    const ctx = {
      supabase: stubSupabase({ admin: false, auditor: false }),
      userId: "user-nope",
      claims: null,
    };

    await expect(guard(ctx, true)).rejects.toThrow(/Forbidden \[cid=/);
    const entry = writeAuditMock.mock.calls[0]![0]!;
    expect(entry.action).toBe("admin.blocked_forbidden");
    expect((entry.details as { reason: string }).reason).toBe(
      "not admin or auditor",
    );
  });

  it("does NOT write an audit entry when the caller IS an admin", async () => {
    currentRequest = mkRequest("POST", goodHeaders);
    const ctx = {
      supabase: stubSupabase({ admin: true }),
      userId: "user-ok",
      claims: { email: "ok@example.com" },
    };

    const result = await guard(ctx, false);
    expect(result).toEqual({ isAdmin: true, isAuditor: false });
    expect(writeAuditMock).not.toHaveBeenCalled();
  });

  it("allows auditor when allowAuditor=true and does not audit", async () => {
    currentRequest = mkRequest("POST", goodHeaders);
    const ctx = {
      supabase: stubSupabase({ admin: false, auditor: true }),
      userId: "user-aud",
      claims: null,
    };

    const result = await guard(ctx, true);
    expect(result).toEqual({ isAdmin: false, isAuditor: true });
    expect(writeAuditMock).not.toHaveBeenCalled();
  });
});

describe("guard() — request context", () => {
  it("throws Unauthorized (no audit) when no Request is available", async () => {
    currentRequest = null;
    await expect(
      guard(
        { supabase: stubSupabase({ admin: true }), userId: "u", claims: null },
        false,
      ),
    ).rejects.toThrow(/Unauthorized/);
    expect(writeAuditMock).not.toHaveBeenCalled();
  });
});
