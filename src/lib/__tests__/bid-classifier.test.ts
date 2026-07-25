import { describe, it, expect } from "vitest";
import { classifyBidFailure, formatBidClassification } from "@/lib/bid-classifier";

describe("classifyBidFailure", () => {
  it("classifies RLS 42501 as fail-fast/rls", () => {
    const c = classifyBidFailure({ code: "42501", message: 'new row violates row-level security policy for table "bids"' });
    expect(c.decision).toBe("fail-fast");
    expect(c.rule).toBe("rls");
    expect(c.kind).toBe("policy");
  });

  it("classifies business rule (auction closed) as fail-fast/business", () => {
    const c = classifyBidFailure(new Error("Auction is closed"));
    expect(c).toMatchObject({ decision: "fail-fast", rule: "business", kind: "closed" });
  });

  it("classifies 502 as retry/http-status", () => {
    const c = classifyBidFailure({ status: 502, message: "Bad Gateway" });
    expect(c.decision).toBe("retry");
    expect(c.rule).toBe("http-status");
  });

  it("classifies 429 as retry/rate-limit", () => {
    const c = classifyBidFailure({ status: 429, message: "Too many requests" });
    expect(c).toMatchObject({ decision: "retry", rule: "rate-limit", kind: "rate_limited" });
  });

  it("classifies transient PG SQLSTATE 40001 as retry/pg-sqlstate", () => {
    const c = classifyBidFailure({ code: "40001", message: "serialization failure" });
    expect(c).toMatchObject({ decision: "retry", rule: "pg-sqlstate" });
  });

  it("classifies fetch failed text as retry/text-pattern", () => {
    const c = classifyBidFailure(new Error("fetch failed"));
    expect(c).toMatchObject({ decision: "retry", rule: "text-pattern", kind: "network" });
  });

  it("classifies feature-flag disabled as fail-fast/feature-disabled", () => {
    const c = classifyBidFailure(new Error("bidding is disabled"));
    expect(c.rule).toBe("feature-disabled");
    expect(c.decision).toBe("fail-fast");
  });

  it("classifies unknown as fail-fast/unknown", () => {
    const c = classifyBidFailure(new Error("some brand new thing"));
    expect(c).toMatchObject({ decision: "fail-fast", rule: "unknown", kind: "unknown" });
  });

  it("emits the CI-compatible marker line", () => {
    const line = formatBidClassification(
      classifyBidFailure({ code: "42501", message: "row-level security" }),
    );
    expect(line).toMatch(/^\[classify decision=fail-fast rule=rls detail=.+ kind=policy\]$/);
  });
});
