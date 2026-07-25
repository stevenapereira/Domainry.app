import { DomainCard } from "@/components/site/DomainCard";

/**
 * Single source of truth for how an auction is rendered as a card.
 * Both `/auctions` and `/browse` MUST route auction rendering through this
 * component so the two pages can't visually drift again.
 *
 * Accepts either shape:
 *  - `/auctions`: dedicated `auction` object next to a bare `listing`.
 *  - `/browse`:   flattened `auction_*` fields already merged onto the listing
 *                 by `getListings` enrichment.
 */

export type AuctionCardListing = {
  id: string;
  domain: string;
  slug: string;
  tld: string;
  currency: string | null;
  status: string;
  // Optional flattened fields from browse enrichment.
  auction_starts_at?: string | null;
  auction_ends_at?: string | null;
  auction_current_bid?: number | null;
  auction_bid_count?: number | null;
  // Extra fields DomainCard reads (favorites_count, is_premium, etc.) are
  // spread through unchanged.
  [key: string]: unknown;
};

export type AuctionMeta = {
  starts_at: string | null;
  ends_at: string | null;
  current_bid: number | null;
  starting_bid?: number | null;
  bid_count: number | null;
};

export function AuctionCard({
  listing,
  auction,
}: {
  listing: AuctionCardListing;
  /** Explicit auction row (used by `/auctions`). Optional — if omitted, the
   *  flattened `auction_*` fields on `listing` are used (used by `/browse`). */
  auction?: AuctionMeta;
}) {
  const startsAt = normalizeIso(auction?.starts_at ?? listing.auction_starts_at ?? null);
  const endsAt = normalizeIso(auction?.ends_at ?? listing.auction_ends_at ?? null);
  const currentBid = normalizeNumber(
    auction?.current_bid ?? auction?.starting_bid ?? listing.auction_current_bid ?? null,
  );
  const bidCount = normalizeCount(auction?.bid_count ?? listing.auction_bid_count ?? 0);

  // Normalize the listing shape DomainCard expects for auctions.
  const cardListing = {
    ...listing,
    listing_type: "auction" as const,
    buy_price: null as number | null,
    monthly_price: null as number | null,
    reserve_price: (listing as { reserve_price?: number | null }).reserve_price ?? null,
  };

  return (
    <DomainCard
      listing={cardListing as never}
      endsAt={endsAt}
      startsAt={startsAt}
      currentBid={currentBid}
      bidCount={bidCount}
    />
  );
}

// ---- Input normalization ---------------------------------------------------
// Loader/DB data can drift (nulls, NaN from divide-by-zero aggregates, ISO
// strings that don't parse, string-typed counts from JSON). The card must
// never render "NaN", crash `new Date(...)`, or leak negative bid totals —
// so we coerce at the boundary and treat anything unusable as absent.

function normalizeIso(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? value : null;
}

function normalizeNumber(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isFinite(value)) return null;
  return value;
}

function normalizeCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}
