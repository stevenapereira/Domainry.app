import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import { assertFeatureEnabled } from "@/lib/feature-flags.functions";

const placeBidInput = z.object({
  auctionId: z.string().uuid(),
  amount: z.number().positive().max(10_000_000),
  maxAmount: z.number().positive().max(10_000_000).optional().nullable(),
  // Optional client-supplied idempotency key. Same key + same bidder +
  // same auction returns the original outcome verbatim on retry.
  idempotencyKey: z.string().uuid().optional(),
});

export const placeBid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => placeBidInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertFeatureEnabled("bidding_enabled");
    const bidCid = (globalThis.crypto?.randomUUID?.() ?? `bid_${Date.now().toString(36)}`);
    const { getCurrentCorrelationId } = await import("@/lib/correlation-context.server");
    const requestCid = getCurrentCorrelationId() ?? null;
    console.info("[placeBid/auctions] attempt", {
      bid_cid: bidCid,
      request_cid: requestCid,
      auction_id: data.auctionId,
      actor_id: context.userId,
      amount: data.amount,
      has_idempotency_key: Boolean(data.idempotencyKey),
    });
    const { data: result, error } = await context.supabase.rpc("place_bid", {
      p_auction_id: data.auctionId,
      p_amount: data.amount,
      p_max_amount: data.maxAmount ?? undefined,
      p_idempotency_key: data.idempotencyKey,
    });
    if (error) {
      const { toBidErrorResult, toFriendlyBidError } = await import("@/lib/bid-errors");
      const { classifyBidFailure, formatBidClassification } = await import("@/lib/bid-classifier");
      const friendly = toFriendlyBidError(error);
      const classification = classifyBidFailure(error);
      console.error("[placeBid/auctions] rpc failed", {
        bid_cid: bidCid,
        request_cid: requestCid,
        source: "auctions.placeBid",
        code: (error as { code?: string }).code,
        status: (error as { status?: number }).status ?? null,
        kind: friendly.kind,
        decision: classification.decision,
        rule: classification.rule,
        rule_detail: classification.detail,
        raw: error.message,
      });
      console.error(`[placeBid/auctions] ${formatBidClassification(classification)} bid_cid=${bidCid} request_cid=${requestCid ?? "-"} source=auctions.placeBid`);
      if (friendly.kind === "policy") {
        const { recordBidRlsAlert } = await import("@/lib/bid-alerts.server");
        await recordBidRlsAlert({
          source: "auctions.placeBid",
          auctionId: data.auctionId,
          actorId: context.userId,
          rawCode: (error as { code?: string }).code ?? null,
          rawMessage: error.message,
          bidCid,
          requestCid,
        });
      }
      const { recordBidFailure } = await import("@/lib/bid-failure-log.server");
      await recordBidFailure({
        source: "auctions.placeBid",
        auctionId: data.auctionId,
        actorId: context.userId,
        bidCid,
        requestCid,
        classification,
        code: (error as { code?: string }).code ?? null,
        status: (error as { status?: number }).status ?? null,
        rawMessage: error.message,
      });
      return { ...toBidErrorResult(error), bid_cid: bidCid, classification };
    }
    const replay = Boolean(
      result && typeof result === "object" && (result as Record<string, unknown>).idempotent_replay,
    );
    console.info("[placeBid/auctions] ok", {
      bid_cid: bidCid,
      request_cid: requestCid,
      idempotent_replay: replay,
    });
    return { ok: true as const, result, idempotent_replay: replay, bid_cid: bidCid };
  });

export const listMyAuctionNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("auction_notifications")
      .select("id, auction_id, listing_id, kind, title, body, metadata, read_at, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return { items: [], error: error.message };
    return { items: data ?? [] };
  });

export const markAuctionNotificationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("auction_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", data.id);
    return { ok: !error, error: error?.message };
  });

export const adminCancelAuction = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z.object({ auctionId: z.string().uuid(), reason: z.string().min(1).max(500) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("admin_cancel_auction", {
      p_auction_id: data.auctionId,
      p_reason: data.reason,
    });
    return { ok: !error, error: error?.message };
  });

export const adminExtendAuction = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z.object({ auctionId: z.string().uuid(), minutes: z.number().int().min(1).max(10080) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("admin_extend_auction", {
      p_auction_id: data.auctionId,
      p_minutes: data.minutes,
    });
    return { ok: !error, error: error?.message };
  });

export const adminBanBidder = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z.object({
      userId: z.string().uuid(),
      auctionId: z.string().uuid().optional().nullable(),
      reason: z.string().min(1).max(500),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("admin_ban_bidder", {
      p_user_id: data.userId,
      p_auction_id: (data.auctionId ?? null) as unknown as string,
      p_reason: data.reason,
    });
    return { ok: !error, error: error?.message };
  });
