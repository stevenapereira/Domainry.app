/**
 * Production classifier for `place_bid` failures. Runs on every failure in
 * both `placeBid` server functions and logs the full decision — including
 * which rule matched and why — so operators can reconstruct retry-vs-
 * fail-fast behavior from server logs alone.
 *
 * Decision taxonomy (identical to the CI regression harness so the same
 * grep patterns work against production logs):
 *
 *   1. RLS-shaped error       -> fail-fast (security-relevant)
 *   2. Business-rule message  -> fail-fast (deterministic rejection)
 *   3. Auth / not-authenticated -> fail-fast
 *   4. Feature disabled       -> fail-fast
 *   5. Retryable HTTP status  -> retry
 *   6. Retryable PG SQLSTATE  -> retry
 *   7. Rate-limited           -> retry
 *   8. Retryable text pattern -> retry
 *   9. Anything else          -> fail-fast (unknown; do not mask)
 *
 * The formatted line uses the same `[classify decision=... rule=... detail=...]`
 * shape scripts/ci/annotate-place-bid-failures.mjs and
 * scripts/ci/run-place-bid-with-reruns.mjs already parse — do NOT change
 * that format without updating those scripts.
 */

import type { BidErrorKind } from "@/lib/bid-errors";

export type BidClassificationDecision = "retry" | "fail-fast";
export type BidClassificationRule =
  | "rls"
  | "business"
  | "auth"
  | "feature-disabled"
  | "http-status"
  | "pg-sqlstate"
  | "rate-limit"
  | "text-pattern"
  | "unknown";

export interface BidClassification {
  decision: BidClassificationDecision;
  rule: BidClassificationRule;
  /** Short human-readable reason (rule id + matched token). */
  detail: string;
  /** Downstream friendly-error kind, kept for cross-referencing. */
  kind: BidErrorKind;
}

interface RawErrorLike {
  code?: string | number | null;
  status?: number | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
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
      message: typeof o.message === "string" ? o.message : null,
      details: typeof o.details === "string" ? o.details : null,
      hint: typeof o.hint === "string" ? o.hint : null,
      name: typeof o.name === "string" ? o.name : null,
    };
  }
  return {};
}

const TRANSIENT_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504, 522, 524]);
const TRANSIENT_PG_CODES = new Set<string>([
  "08000", "08003", "08006", "08001", "08004",
  "57P01", "57P02", "57P03",
  "53300", "53400",
  "40001", "40P01",
  "XX000",
]);

const TRANSIENT_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "fetch-failed", pattern: /fetch failed/i },
  { name: "network-error", pattern: /network(?:\s|_)?error/i },
  { name: "econnreset", pattern: /ECONNRESET/i },
  { name: "etimedout", pattern: /ETIMEDOUT/i },
  { name: "enotfound", pattern: /ENOTFOUND/i },
  { name: "eai-again", pattern: /EAI_AGAIN/i },
  { name: "socket-hang-up", pattern: /socket hang up/i },
  { name: "request-timeout", pattern: /request timed out/i },
  { name: "timeout-error", pattern: /TimeoutError/i },
  { name: "bad-gateway", pattern: /Bad Gateway/i },
  { name: "service-unavailable", pattern: /Service Unavailable/i },
  { name: "gateway-timeout", pattern: /Gateway Timeout/i },
  { name: "upstream-transient", pattern: /upstream (?:connect|request) (?:error|timeout)/i },
];

const BUSINESS_RULES: Array<{ name: string; pattern: RegExp; kind: BidErrorKind }> = [
  { name: "auction-not-found", pattern: /Auction not found/i, kind: "not_found" },
  { name: "self-bid", pattern: /Cannot bid on your own auction/i, kind: "self_bid" },
  { name: "auction-closed", pattern: /Auction is closed/i, kind: "closed" },
  { name: "auction-not-started", pattern: /Auction has not started/i, kind: "not_started" },
  { name: "auction-ended", pattern: /Auction has ended/i, kind: "ended" },
  { name: "bidder-banned", pattern: /banned from bidding/i, kind: "banned" },
  { name: "amount-non-positive", pattern: /Bid amount must be positive|amount must be positive/i, kind: "amount_invalid" },
  { name: "max-below-amount", pattern: /Max bid cannot be less/i, kind: "max_invalid" },
  { name: "below-min-increment", pattern: /Bid must be at least/i, kind: "below_min" },
  { name: "idem-wrong-bidder", pattern: /Idempotency key belongs to another bidder/i, kind: "policy" },
  { name: "idem-wrong-auction", pattern: /Idempotency key already used for a different auction/i, kind: "amount_invalid" },
];

function isRls(raw: RawErrorLike): boolean {
  if (raw.code === "42501") return true;
  const m = raw.message ?? "";
  return /row-level security|violates row-level security policy|permission denied for/i.test(m);
}

/**
 * Classify a `place_bid` RPC / server-fn error. Never throws; unknown
 * inputs return `{ decision: "fail-fast", rule: "unknown" }`.
 */
export function classifyBidFailure(input: unknown): BidClassification {
  const raw = normalize(input);
  const msg = raw.message ?? "";
  const combined = `${raw.name ?? ""} ${msg} ${raw.details ?? ""} ${raw.hint ?? ""}`;

  // 1. RLS-shaped — highest priority. Retrying an RLS denial cannot help
  //    and doing so would mask a real policy regression.
  if (isRls(raw)) {
    return {
      decision: "fail-fast",
      rule: "rls",
      detail: raw.code === "42501" ? "code=42501" : "message~row-level security",
      kind: "policy",
    };
  }

  // 2. Business-rule rejection from the place_bid RPC.
  const biz = BUSINESS_RULES.find((r) => r.pattern.test(msg));
  if (biz) {
    return { decision: "fail-fast", rule: "business", detail: biz.name, kind: biz.kind };
  }

  // 3. Auth. 401 or unauthenticated JWT text.
  if (raw.status === 401 || /not authenticated|Unauthorized|JWT/i.test(msg)) {
    return { decision: "fail-fast", rule: "auth", detail: raw.status ? `status=${raw.status}` : "message~jwt", kind: "not_authenticated" };
  }

  // 4. Feature-flag disabled — hard off, not transient.
  if (/bidding.*(disabled|off|not enabled)|feature.*disabled/i.test(msg)) {
    return { decision: "fail-fast", rule: "feature-disabled", detail: "flag=bidding_enabled", kind: "feature_disabled" };
  }

  // 5. Retryable HTTP status.
  if (raw.status && TRANSIENT_STATUSES.has(raw.status)) {
    // 429 is a rate-limit, still retryable but classified separately for logs.
    if (raw.status === 429) {
      return { decision: "retry", rule: "rate-limit", detail: "status=429", kind: "rate_limited" };
    }
    return { decision: "retry", rule: "http-status", detail: `status=${raw.status}`, kind: "network" };
  }

  // 6. Retryable Postgres SQLSTATE.
  if (raw.code && typeof raw.code === "string" && TRANSIENT_PG_CODES.has(raw.code)) {
    return { decision: "retry", rule: "pg-sqlstate", detail: `code=${raw.code}`, kind: "network" };
  }

  // 7. Rate-limit text without a 429 status.
  if (/rate.?limit|too many requests/i.test(msg)) {
    return { decision: "retry", rule: "rate-limit", detail: "message~rate-limit", kind: "rate_limited" };
  }

  // 8. Retryable text pattern (network family).
  const hit = TRANSIENT_PATTERNS.find((r) => r.pattern.test(combined));
  if (hit) {
    return { decision: "retry", rule: "text-pattern", detail: `message~${hit.name}`, kind: "network" };
  }

  return { decision: "fail-fast", rule: "unknown", detail: "no rule matched", kind: "unknown" };
}

/**
 * Log-line format shared with the CI harness. Keep the shape stable — the
 * rerunner and annotator scripts grep for `[classify decision=...]`.
 */
export function formatBidClassification(c: BidClassification): string {
  return `[classify decision=${c.decision} rule=${c.rule} detail=${c.detail} kind=${c.kind}]`;
}
