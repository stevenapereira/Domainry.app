// Server-only: records a security-audit entry every time the sanitizer
// classifies a placeBid failure as a policy (RLS) violation. Callers must
// dynamic-import this module from inside a server function handler so it
// never ships to the client bundle.
import { writeAudit } from "@/lib/audit.server";

export const BID_RLS_AUDIT_ACTION = "security.bid_rls_violation";

export interface RecordBidRlsAlertInput {
  auctionId?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  rawCode?: string | number | null;
  rawMessage?: string | null;
  source: "marketplace.placeBid" | "auctions.placeBid";
  /** Per-attempt bid correlation ID — surfaced in logs and audit details so
   * a specific failed bid can be traced across server logs, audit rows,
   * client toasts, and integration/regression test diagnostics. */
  bidCid?: string | null;
  /** Sticky per-tab correlation ID from the `x-correlation-id` header. */
  requestCid?: string | null;
}

export async function recordBidRlsAlert(input: RecordBidRlsAlertInput): Promise<void> {
  console.error("[alert] bid RLS violation", {
    source: input.source,
    auction_id: input.auctionId ?? null,
    actor_id: input.actorId ?? null,
    code: input.rawCode ?? null,
    bid_cid: input.bidCid ?? null,
    request_cid: input.requestCid ?? null,
  });
  await writeAudit({
    category: "security",
    action: BID_RLS_AUDIT_ACTION,
    actor_id: input.actorId ?? null,
    actor_email: input.actorEmail ?? null,
    target_type: "bids",
    target_id: input.auctionId ?? null,
    details: {
      source: input.source,
      raw_code: input.rawCode ?? null,
      raw_message: input.rawMessage ?? null,
      alert: "bid_rls_violation",
      bid_cid: input.bidCid ?? null,
      correlation_id: input.requestCid ?? null,
    },
  });
}
