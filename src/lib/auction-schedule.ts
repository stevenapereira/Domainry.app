/**
 * Shared auction scheduling validation.
 *
 * A scheduled auction start must be within a 5-day forward window and not
 * meaningfully in the past. Both the client form (listings.new.tsx) and the
 * server input schema (marketplace.functions.ts) delegate to this helper so
 * the range is enforced identically everywhere.
 */

export const PAST_TOLERANCE_MS = 60_000; // allow 60s past skew for clock drift
export const MAX_SCHEDULE_MS = 5 * 86_400_000; // 5 days ahead

/** Return true when `iso` parses to a timestamp within [now-60s, now+5d]. */
export function isValidAuctionStart(iso: string, nowMs: number = Date.now()): boolean {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return t >= nowMs - PAST_TOLERANCE_MS && t <= nowMs + MAX_SCHEDULE_MS;
}

export const AUCTION_SCHEDULE_ERROR =
  "Start time must be within the next 5 days (and not in the past).";
