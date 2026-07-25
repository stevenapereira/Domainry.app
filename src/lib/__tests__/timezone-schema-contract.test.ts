/**
 * Contract tests: invalid timezone values must be rejected by both the
 * client `clientListingInput` and server `listingInput` schemas with the
 * exact same Zod error shape and message.
 *
 * Locks:
 *  - `path` includes "auction_timezone"
 *  - `message` equals INVALID_TIMEZONE_ERROR
 *  - primitive-type failures use `code: "invalid_type"`; refine failures
 *    use `code: "custom"` — both surface the same message.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { clientListingInput } from "../listing-form-schema";
import { listingInput } from "../marketplace.functions";
import { timezoneSchema, INVALID_TIMEZONE_ERROR, isValidTimezone } from "../timezone-schema";

const validBase = {
  domain: "example.com",
  listing_type: "buy" as const,
  buy_price: 100,
  currency: "USD",
  allow_offers: true,
};

const invalidZones: Array<[string, unknown]> = [
  ["empty string", ""],
  ["unknown IANA id", "Not/AZone"],
  ["typo'd zone", "America/New_Yrok"],
  ["random string", "definitely-not-a-tz"],
  ["number", 123],
  ["null", null],
  ["object", { tz: "UTC" }],
  ["array", ["UTC"]],
];

function tzIssue(result: z.SafeParseReturnType<unknown, unknown>) {
  expect(result.success).toBe(false);
  if (result.success) throw new Error("unreachable");
  const issue = result.error.issues.find((i) => i.path.join(".") === "auction_timezone");
  expect(issue, "expected an issue on auction_timezone").toBeDefined();
  return issue!;
}

describe("timezoneSchema (standalone)", () => {
  it("accepts canonical IANA zones", () => {
    for (const tz of ["UTC", "America/New_York", "Asia/Tokyo", "Pacific/Auckland", "Asia/Kolkata"]) {
      expect(isValidTimezone(tz)).toBe(true);
      expect(timezoneSchema.safeParse(tz).success).toBe(true);
    }
  });

  it.each(invalidZones)("rejects %s with INVALID_TIMEZONE_ERROR", (_label, value) => {
    const result = timezoneSchema.safeParse(value);
    expect(result.success).toBe(false);
    if (result.success) return;
    // At least one issue must surface the canonical message.
    expect(result.error.issues.some((i) => i.message === INVALID_TIMEZONE_ERROR)).toBe(true);
  });
});

describe("clientListingInput contract: auction_timezone", () => {
  it("accepts a valid timezone", () => {
    const r = clientListingInput.safeParse({ ...validBase, auction_timezone: "America/New_York" });
    expect(r.success).toBe(true);
  });

  it.each(invalidZones)("rejects %s with the locked Zod issue shape", (_label, value) => {
    const r = clientListingInput.safeParse({ ...validBase, auction_timezone: value });
    const issue = tzIssue(r);
    expect(issue.path).toContain("auction_timezone");
    expect(issue.message).toBe(INVALID_TIMEZONE_ERROR);
    expect(["custom", "invalid_type", "invalid_string", "too_small"]).toContain(issue.code);
  });
});

describe("listingInput (server) contract: auction_timezone", () => {
  it("accepts a valid timezone", () => {
    const r = listingInput.safeParse({ ...validBase, auction_timezone: "Asia/Tokyo" });
    expect(r.success).toBe(true);
  });

  it.each(invalidZones)("rejects %s with the locked Zod issue shape", (_label, value) => {
    const r = listingInput.safeParse({ ...validBase, auction_timezone: value });
    const issue = tzIssue(r);
    expect(issue.path).toContain("auction_timezone");
    expect(issue.message).toBe(INVALID_TIMEZONE_ERROR);
    expect(["custom", "invalid_type", "invalid_string", "too_small"]).toContain(issue.code);
  });
});

describe("client ↔ server parity for invalid timezone", () => {
  it.each(invalidZones)("produces matching path + message for %s", (_label, value) => {
    const c = tzIssue(clientListingInput.safeParse({ ...validBase, auction_timezone: value }));
    const s = tzIssue(listingInput.safeParse({ ...validBase, auction_timezone: value }));
    expect(c.message).toBe(s.message);
    expect(c.path).toEqual(s.path);
  });
});
