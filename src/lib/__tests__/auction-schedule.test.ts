import { describe, it, expect } from "vitest";
import {
  isValidAuctionStart,
  AUCTION_SCHEDULE_ERROR,
  MAX_SCHEDULE_MS,
  PAST_TOLERANCE_MS,
} from "@/lib/auction-schedule";
import { listingInput } from "@/lib/marketplace.functions";

const NOW = Date.parse("2026-07-16T12:00:00.000Z");

function iso(ms: number) {
  return new Date(ms).toISOString();
}

function baseAuction(startsAt?: string) {
  return {
    domain: "example.com",
    listing_type: "auction" as const,
    starting_bid: 100,
    auction_days: 7 as const,
    currency: "USD",
    allow_offers: true,
    ...(startsAt ? { auction_starts_at: startsAt } : {}),
  };
}

describe("isValidAuctionStart (shared helper)", () => {
  it("accepts now and up to +5 days", () => {
    expect(isValidAuctionStart(iso(NOW), NOW)).toBe(true);
    expect(isValidAuctionStart(iso(NOW + 60_000), NOW)).toBe(true);
    expect(isValidAuctionStart(iso(NOW + MAX_SCHEDULE_MS - 1), NOW)).toBe(true);
    expect(isValidAuctionStart(iso(NOW + MAX_SCHEDULE_MS), NOW)).toBe(true);
  });

  it("rejects times beyond +5 days", () => {
    expect(isValidAuctionStart(iso(NOW + MAX_SCHEDULE_MS + 1_000), NOW)).toBe(false);
    expect(isValidAuctionStart(iso(NOW + 6 * 86_400_000), NOW)).toBe(false);
    expect(isValidAuctionStart(iso(NOW + 30 * 86_400_000), NOW)).toBe(false);
  });

  it("rejects times meaningfully in the past (beyond 60s skew)", () => {
    expect(isValidAuctionStart(iso(NOW - PAST_TOLERANCE_MS - 1_000), NOW)).toBe(false);
    expect(isValidAuctionStart(iso(NOW - 5 * 60_000), NOW)).toBe(false);
    expect(isValidAuctionStart(iso(NOW - 86_400_000), NOW)).toBe(false);
  });

  it("tolerates 60s clock skew into the past", () => {
    expect(isValidAuctionStart(iso(NOW - 30_000), NOW)).toBe(true);
    expect(isValidAuctionStart(iso(NOW - PAST_TOLERANCE_MS), NOW)).toBe(true);
  });

  it("rejects unparseable timestamps", () => {
    expect(isValidAuctionStart("not-a-date", NOW)).toBe(false);
  });
});

describe("server listingInput schema — auction scheduling window", () => {
  it("accepts a start within the 5-day window", () => {
    const in3days = iso(Date.now() + 3 * 86_400_000);
    expect(() => listingInput.parse(baseAuction(in3days))).not.toThrow();
  });

  it("blocks a start beyond +5 days", () => {
    const in6days = iso(Date.now() + 6 * 86_400_000);
    const result = listingInput.safeParse(baseAuction(in6days));
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join(".") === "auction_starts_at");
      expect(issue?.message).toBe(AUCTION_SCHEDULE_ERROR);
    }
  });

  it("blocks a start in the past (beyond skew)", () => {
    const past = iso(Date.now() - 10 * 60_000);
    const result = listingInput.safeParse(baseAuction(past));
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join(".") === "auction_starts_at");
      expect(issue?.message).toBe(AUCTION_SCHEDULE_ERROR);
    }
  });

  it("blocks a start 30 days out", () => {
    const far = iso(Date.now() + 30 * 86_400_000);
    expect(listingInput.safeParse(baseAuction(far)).success).toBe(false);
  });

  it("permits omitted auction_starts_at (start-now path)", () => {
    expect(listingInput.safeParse(baseAuction()).success).toBe(true);
  });
});

describe("boundary conditions — exact edges of the window", () => {
  it("accepts start exactly at `now` (lower boundary)", () => {
    expect(isValidAuctionStart(iso(NOW), NOW)).toBe(true);
  });

  it("accepts start exactly at now + 5 days (upper boundary)", () => {
    expect(isValidAuctionStart(iso(NOW + MAX_SCHEDULE_MS), NOW)).toBe(true);
  });

  it("accepts start exactly at now - PAST_TOLERANCE_MS (past edge)", () => {
    expect(isValidAuctionStart(iso(NOW - PAST_TOLERANCE_MS), NOW)).toBe(true);
  });

  it("rejects start 1ms past the upper boundary", () => {
    expect(isValidAuctionStart(iso(NOW + MAX_SCHEDULE_MS + 1), NOW)).toBe(false);
  });

  it("rejects start 1ms past the past-tolerance edge", () => {
    expect(isValidAuctionStart(iso(NOW - PAST_TOLERANCE_MS - 1), NOW)).toBe(false);
  });

  it("server schema accepts the exact upper boundary", () => {
    const now = Date.now();
    // Small buffer (100ms) so parsing/eval latency doesn't push us over.
    const at = iso(now + MAX_SCHEDULE_MS - 100);
    expect(listingInput.safeParse(baseAuction(at)).success).toBe(true);
  });

  it("server schema rejects one second past the upper boundary", () => {
    const at = iso(Date.now() + MAX_SCHEDULE_MS + 1_000);
    expect(listingInput.safeParse(baseAuction(at)).success).toBe(false);
  });
});

describe("timezone and DST edge cases", () => {
  // The helper operates on epoch ms; ISO strings with any offset must resolve
  // to the same instant. These tests pin specific DST transitions in common
  // zones and assert the window check ignores wall-clock discontinuities.

  it("treats equivalent instants with different offsets identically", () => {
    // 2026-07-18T12:00:00Z expressed three ways.
    const utc = "2026-07-18T12:00:00.000Z";
    const nyDst = "2026-07-18T08:00:00.000-04:00"; // EDT (UTC-4)
    const tokyo = "2026-07-18T21:00:00.000+09:00"; // JST (UTC+9)
    for (const s of [utc, nyDst, tokyo]) {
      expect(new Date(s).getTime()).toBe(Date.parse(utc));
      expect(isValidAuctionStart(s, NOW)).toBe(true);
    }
  });

  it("US spring-forward 2027-03-14 02:00 EST→EDT: ISO with -05:00 vs -04:00 map to correct instants", () => {
    // The wall-clock 02:30 EST does not exist; a UI must emit the resolved
    // instant. Both pre-jump (-05:00) and post-jump (-04:00) ISO strings must
    // validate against a `now` shortly before the transition.
    const now = Date.parse("2027-03-13T12:00:00.000Z");
    const preJump = "2027-03-14T01:30:00.000-05:00"; // 06:30Z, ~18h ahead
    const postJump = "2027-03-14T03:30:00.000-04:00"; // 07:30Z, ~19h ahead
    expect(isValidAuctionStart(preJump, now)).toBe(true);
    expect(isValidAuctionStart(postJump, now)).toBe(true);
  });

  it("EU fall-back 2026-10-25 03:00 CEST→CET: ambiguous local time is unambiguous via offset", () => {
    // 02:30 local occurs twice; each occurrence has a distinct offset.
    const now = Date.parse("2026-10-24T12:00:00.000Z");
    const firstOccurrence = "2026-10-25T02:30:00.000+02:00"; // 00:30Z
    const secondOccurrence = "2026-10-25T02:30:00.000+01:00"; // 01:30Z
    expect(new Date(secondOccurrence).getTime() - new Date(firstOccurrence).getTime()).toBe(3_600_000);
    expect(isValidAuctionStart(firstOccurrence, now)).toBe(true);
    expect(isValidAuctionStart(secondOccurrence, now)).toBe(true);
  });

  it("upper boundary honored across a DST transition (no ±1h drift)", () => {
    // `now` is just before US spring-forward; +5d lands after the jump.
    // The helper must compare instants, not wall-clock days, so exactly +5d
    // is accepted and +5d+1h is not.
    const now = Date.parse("2027-03-13T12:00:00.000Z");
    const fiveDays = iso(now + MAX_SCHEDULE_MS);
    const fiveDaysPlus1h = iso(now + MAX_SCHEDULE_MS + 3_600_000);
    expect(isValidAuctionStart(fiveDays, now)).toBe(true);
    expect(isValidAuctionStart(fiveDaysPlus1h, now)).toBe(false);
  });

  it("accepts Pacific/Kiritimati (+14:00) and Pacific/Niue (-11:00) offsets at the boundary", () => {
    // Extreme offsets stress ISO parsing. Both express the exact NOW instant.
    const kiribati = "2026-07-17T02:00:00.000+14:00"; // == 12:00Z on 2026-07-16
    const niue = "2026-07-16T01:00:00.000-11:00"; // == 12:00Z on 2026-07-16
    expect(new Date(kiribati).getTime()).toBe(NOW);
    expect(new Date(niue).getTime()).toBe(NOW);
    expect(isValidAuctionStart(kiribati, NOW)).toBe(true);
    expect(isValidAuctionStart(niue, NOW)).toBe(true);
  });

  it("Z suffix and +00:00 offset are equivalent at the upper boundary", () => {
    const upperZ = new Date(NOW + MAX_SCHEDULE_MS).toISOString(); // ends with Z
    const upperOffset = upperZ.replace("Z", "+00:00");
    expect(isValidAuctionStart(upperZ, NOW)).toBe(true);
    expect(isValidAuctionStart(upperOffset, NOW)).toBe(true);
  });
});
