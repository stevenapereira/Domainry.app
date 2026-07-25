/**
 * Snapshot parity test for the client and server auction-listing schemas.
 *
 * Both `clientListingInput` (used by the /listings/new form) and
 * `listingInput` (used by the createListing server function) must:
 *   1. Surface the SAME `AUCTION_SCHEDULE_ERROR` message on the same
 *      `auction_starts_at` path when the scheduled start is out of window.
 *   2. Produce an equivalent issue "shape" (path + message + code) for the
 *      scheduling failure so client-side error mapping stays valid.
 *
 * If either schema drifts (different wording, different path, different
 * code, different field), the snapshot below fails and forces a review.
 */
import { describe, it, expect } from "vitest";
import type { ZodIssue } from "zod";
import { clientListingInput } from "@/lib/listing-form-schema";
import { listingInput } from "@/lib/marketplace.functions";
import { AUCTION_SCHEDULE_ERROR } from "@/lib/auction-schedule";

const OUT_OF_WINDOW = new Date(Date.now() + 30 * 86_400_000).toISOString();

const auctionPayload = {
  domain: "example.com",
  listing_type: "auction" as const,
  starting_bid: 100,
  auction_days: 7 as const,
  currency: "USD",
  allow_offers: true,
  auction_starts_at: OUT_OF_WINDOW,
};

/** Reduce a Zod issue to only the fields that define its public "shape". */
function shapeOf(issue: ZodIssue) {
  return {
    path: issue.path.join("."),
    message: issue.message,
    code: issue.code,
  };
}

describe("listing schema parity — client vs server", () => {
  it("both schemas reject out-of-window auction_starts_at", () => {
    expect(clientListingInput.safeParse(auctionPayload).success).toBe(false);
    expect(listingInput.safeParse(auctionPayload).success).toBe(false);
  });

  it("both surface AUCTION_SCHEDULE_ERROR on auction_starts_at with the same shape", () => {
    const client = clientListingInput.safeParse(auctionPayload);
    const server = listingInput.safeParse(auctionPayload);
    if (client.success || server.success) throw new Error("expected both to fail");

    const clientIssue = client.error.issues.find(
      (i) => i.path.join(".") === "auction_starts_at",
    );
    const serverIssue = server.error.issues.find(
      (i) => i.path.join(".") === "auction_starts_at",
    );
    expect(clientIssue).toBeDefined();
    expect(serverIssue).toBeDefined();

    // The message wording must exactly match the shared constant on both sides.
    expect(clientIssue!.message).toBe(AUCTION_SCHEDULE_ERROR);
    expect(serverIssue!.message).toBe(AUCTION_SCHEDULE_ERROR);

    // Shape parity — path, message, and issue code must be identical.
    expect(shapeOf(clientIssue!)).toEqual(shapeOf(serverIssue!));

    // Frozen snapshot — any drift on either side breaks this.
    expect(shapeOf(clientIssue!)).toMatchInlineSnapshot(`
      {
        "code": "custom",
        "message": "Start time must be within the next 5 days (and not in the past).",
        "path": "auction_starts_at",
      }
    `);
  });

  it("both accept an in-window auction_starts_at (positive control)", () => {
    const inWindow = {
      ...auctionPayload,
      auction_starts_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    };
    expect(clientListingInput.safeParse(inWindow).success).toBe(true);
    expect(listingInput.safeParse(inWindow).success).toBe(true);
  });
});
