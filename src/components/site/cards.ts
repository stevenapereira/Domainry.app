// Single shared export entry for the marketplace card system.
//
// Routes MUST import `DomainCard` / `AuctionCard` from `@/components/site/cards`
// (not from the individual files). Centralising the export surface here means:
//   • Renames or file splits inside `src/components/site/` don't cascade into
//     route-file import errors ("missing name" build breaks).
//   • There's exactly one place to add new card variants so `/browse`,
//     `/auctions`, and `/` can't drift again.
//   • Types (`AuctionCardListing`, `AuctionMeta`) are re-exported from the
//     same barrel so callers never need to know the underlying file layout.
export { DomainCard } from "@/components/site/DomainCard";
export { AuctionCard, type AuctionCardListing, type AuctionMeta } from "@/components/site/AuctionCard";
