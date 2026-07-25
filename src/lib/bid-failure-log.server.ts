// Server-only: records every classified placeBid failure to
// public.bid_failure_log for admin review. Dynamic-import from inside
// server function handlers so this module never ships to the client.
import type { BidClassification } from "@/lib/bid-classifier";

export interface RecordBidFailureInput {
  source: "marketplace.placeBid" | "auctions.placeBid";
  auctionId?: string | null;
  actorId?: string | null;
  bidCid?: string | null;
  requestCid?: string | null;
  classification: BidClassification;
  code?: string | number | null;
  status?: number | null;
  rawMessage?: string | null;
}

const MAX_MSG_LEN = 2000;

export async function recordBidFailure(input: RecordBidFailureInput): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("bid_failure_log").insert({
      source: input.source,
      auction_id: input.auctionId ?? null,
      actor_id: input.actorId ?? null,
      bid_cid: input.bidCid ?? null,
      request_cid: input.requestCid ?? null,
      decision: input.classification.decision,
      rule: input.classification.rule,
      rule_detail: input.classification.detail ?? null,
      kind: input.classification.kind ?? null,
      code: input.code == null ? null : String(input.code),
      status: input.status ?? null,
      raw_message: input.rawMessage ? input.rawMessage.slice(0, MAX_MSG_LEN) : null,
    });
    if (error) {
      console.error("[bid-failure-log] insert failed", { message: error.message });
    }
  } catch (err) {
    // Never let logging break the bid flow.
    console.error("[bid-failure-log] insert threw", err);
  }
}
