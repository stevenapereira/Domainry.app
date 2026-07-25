/**
 * Translate Postgres/PostgREST/RPC errors from the `place_bid` path into
 * safe, user-facing messages. This is the ONLY thing bid UIs should ever
 * show a buyer — raw error text can leak RLS internals ("row-level security
 * policy for table bids"), Postgres codes, or schema hints that are both
 * scary and information-disclosing.
 *
 * Two callers:
 *   - `placeBid` server functions: sanitize before returning/throwing so
 *     the wire payload is already safe.
 *   - Client mutation `onError`: defence-in-depth if a new/unknown error
 *     shape ever slips through.
 */

export type BidErrorKind =
  | "not_authenticated"
  | "not_found"
  | "self_bid"
  | "closed"
  | "not_started"
  | "ended"
  | "banned"
  | "amount_invalid"
  | "max_invalid"
  | "below_min"
  | "feature_disabled"
  | "rate_limited"
  | "network"
  | "policy" // RLS — must never surface a raw message
  | "unknown";

export interface FriendlyBidError {
  kind: BidErrorKind;
  /** Short message safe to render in a toast. */
  message: string;
  /** Optional longer hint for a description field. */
  hint?: string;
}

const GENERIC = "We couldn't place your bid. Please try again in a moment.";

interface RawErrorLike {
  code?: string | number | null;
  status?: number | null;
  message?: string | null;
  name?: string | null;
}

function normalize(input: unknown): RawErrorLike {
  if (!input) return {};
  if (typeof input === "string") return { message: input };
  if (input instanceof Error) return { name: input.name, message: input.message };
  if (typeof input === "object") {
    const o = input as Record<string, unknown>;
    return {
      code: (o.code as string | number | null) ?? null,
      status: (o.status as number | null) ?? null,
      message: typeof o.message === "string" ? (o.message as string) : null,
      name: typeof o.name === "string" ? (o.name as string) : null,
    };
  }
  return {};
}

function isRls(raw: RawErrorLike): boolean {
  if (raw.code === "42501") return true;
  const m = raw.message ?? "";
  return /row-level security|violates row-level security policy|permission denied for/i.test(m);
}

function isNetwork(raw: RawErrorLike): boolean {
  if (raw.status && [502, 503, 504, 522, 524].includes(raw.status)) return true;
  const m = `${raw.name ?? ""} ${raw.message ?? ""}`;
  return /fetch failed|network(?:\s|_)?error|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|TimeoutError|Bad Gateway|Gateway Timeout|Service Unavailable/i.test(
    m,
  );
}

/**
 * Map a bid RPC / mutation error to something safe for buyers.
 * NEVER echoes the raw message when the error is RLS/policy-shaped.
 */
export function toFriendlyBidError(input: unknown): FriendlyBidError {
  const raw = normalize(input);
  const msg = raw.message ?? "";

  // Policy failures must never leak — treat as generic to the user, but
  // keep the taxonomy so server logs/telemetry can see the classification.
  if (isRls(raw)) {
    return {
      kind: "policy",
      message: GENERIC,
      hint: "If this keeps happening, please refresh the page and try again.",
    };
  }

  if (isNetwork(raw)) {
    return {
      kind: "network",
      message: "Network hiccup — your bid didn't reach us. Please try again.",
    };
  }

  // Feature flag (from assertFeatureEnabled).
  if (/bidding.*(disabled|off|not enabled)|feature.*disabled/i.test(msg)) {
    return { kind: "feature_disabled", message: "Bidding is temporarily disabled." };
  }

  // Rate limiting.
  if (raw.status === 429 || /rate.?limit|too many requests/i.test(msg)) {
    return { kind: "rate_limited", message: "You're bidding too fast — please wait a moment and try again." };
  }

  // Auth.
  if (raw.status === 401 || /not authenticated|Unauthorized|JWT/i.test(msg)) {
    return { kind: "not_authenticated", message: "Please sign in to place a bid." };
  }

  // Business rules — these come from RAISE EXCEPTION in the place_bid RPC.
  if (/Auction not found/i.test(msg)) {
    return { kind: "not_found", message: "This auction is no longer available." };
  }
  if (/Cannot bid on your own auction/i.test(msg)) {
    return { kind: "self_bid", message: "You can't bid on your own auction." };
  }
  if (/Auction is closed/i.test(msg)) {
    return { kind: "closed", message: "This auction is closed." };
  }
  if (/Auction has not started/i.test(msg)) {
    return { kind: "not_started", message: "This auction hasn't started yet." };
  }
  if (/Auction has ended/i.test(msg)) {
    return { kind: "ended", message: "This auction has ended." };
  }
  if (/banned from bidding/i.test(msg)) {
    return { kind: "banned", message: "You aren't able to bid on this auction." };
  }
  if (/Bid amount must be positive|amount must be positive/i.test(msg)) {
    return { kind: "amount_invalid", message: "Enter a bid amount greater than zero." };
  }
  if (/Max bid cannot be less/i.test(msg)) {
    return { kind: "max_invalid", message: "Your max bid must be at least your bid amount." };
  }
  const minMatch = msg.match(/Bid must be at least\s+([\d.,]+)/i);
  if (minMatch) {
    return {
      kind: "below_min",
      message: `Your bid must be at least ${minMatch[1]}.`,
    };
  }
  if (/Bid must be at least/i.test(msg)) {
    return { kind: "below_min", message: "Your bid is below the minimum next bid." };
  }

  // Zod validation from the server fn's inputValidator.
  if (/must be positive|must be a number|Invalid uuid/i.test(msg)) {
    return { kind: "amount_invalid", message: "Please enter a valid bid amount." };
  }

  return { kind: "unknown", message: GENERIC };
}

/**
 * Sanitize a raw RPC error and return `{ ok: false, ... }` for server fns
 * that use the tagged-union return shape (auctions.functions.ts `placeBid`).
 */
export function toBidErrorResult(input: unknown): {
  ok: false;
  error: string;
  errorKind: BidErrorKind;
} {
  const friendly = toFriendlyBidError(input);
  return { ok: false, error: friendly.message, errorKind: friendly.kind };
}
