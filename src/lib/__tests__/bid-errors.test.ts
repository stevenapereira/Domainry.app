import { describe, it, expect } from "vitest";
import { toFriendlyBidError, toBidErrorResult } from "@/lib/bid-errors";

describe("bid-errors sanitizer", () => {
  it("never leaks RLS error text to users", () => {
    for (const raw of [
      { code: "42501", message: 'new row violates row-level security policy for table "bids"' },
      { message: "permission denied for table bids" },
      { code: "42501", message: "row-level security" },
    ]) {
      const f = toFriendlyBidError(raw);
      expect(f.kind).toBe("policy");
      expect(f.message).not.toMatch(/row-level|policy|permission denied|bids/i);
      expect(f.message).toMatch(/couldn't place your bid/i);
    }
  });

  it("maps each RAISE EXCEPTION from place_bid to a distinct friendly kind", () => {
    const cases: Array<[string, string]> = [
      ["Auction not found", "not_found"],
      ["Cannot bid on your own auction", "self_bid"],
      ["Auction is closed", "closed"],
      ["Auction has not started", "not_started"],
      ["Auction has ended", "ended"],
      ["You are banned from bidding", "banned"],
      ["Bid amount must be positive", "amount_invalid"],
      ["Max bid cannot be less than bid amount", "max_invalid"],
      ["Bid must be at least 25.00", "below_min"],
    ];
    for (const [msg, kind] of cases) {
      expect(toFriendlyBidError({ message: msg }).kind).toBe(kind);
    }
  });

  it("extracts the minimum bid amount into the user-facing text", () => {
    expect(toFriendlyBidError({ message: "Bid must be at least 42.50" }).message).toContain("42.50");
  });

  it("classifies transient network failures", () => {
    for (const raw of [
      new Error("fetch failed"),
      { status: 503, message: "Service Unavailable" },
      { message: "ECONNRESET" },
    ]) {
      expect(toFriendlyBidError(raw).kind).toBe("network");
    }
  });

  it("falls back to a generic message for unknown errors without echoing them", () => {
    const raw = { message: "select foo from bar where baz = 1 -- internal query text" };
    const f = toFriendlyBidError(raw);
    expect(f.kind).toBe("unknown");
    expect(f.message).not.toContain("select");
    expect(f.message).not.toContain("bar");
  });

  it("toBidErrorResult returns the tagged-union shape server fns need", () => {
    const r = toBidErrorResult({ code: "42501", message: "row-level security" });
    expect(r.ok).toBe(false);
    expect(r.errorKind).toBe("policy");
    expect(r.error).not.toMatch(/row-level/i);
  });
});
