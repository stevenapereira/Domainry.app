import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type TraceEvent = {
  at: string;
  source: "bid_failure_log" | "bid_idempotency" | "audit_logs" | "bids";
  kind: string;
  summary: string;
  details: Json;
};

export type BidTraceResult = {
  cid: string;
  events: TraceEvent[];
  counts: {
    failures: number;
    idempotency: number;
    audit: number;
    bids: number;
  };
};

async function assertAdminOrAuditor(context: {
  supabase: { rpc: (n: string, p: Record<string, unknown>) => Promise<{ data: unknown }> };
  userId: string;
}) {
  const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
  ]);
  if (!isAdmin && !isAuditor) throw new Error("Forbidden");
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const input = z.object({ cid: z.string().trim().min(4).max(128) });

export const traceBid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => input.parse(d))
  .handler(async ({ data, context }): Promise<BidTraceResult> => {
    await assertAdminOrAuditor(context as never);
    const cid = data.cid;
    const isUuid = uuidRe.test(cid);

    const sb = context.supabase;

    const failuresP = sb
      .from("bid_failure_log")
      .select(
        "id, created_at, source, auction_id, actor_id, bid_cid, request_cid, decision, rule, rule_detail, kind, code, status, raw_message",
      )
      .or(`bid_cid.eq.${cid},request_cid.eq.${cid}`)
      .order("created_at", { ascending: true })
      .limit(200);

    const idemP = isUuid
      ? sb
          .from("bid_idempotency")
          .select("key, bidder_id, auction_id, result, completed_at, created_at")
          .eq("key", cid)
          .limit(50)
      : Promise.resolve({ data: [] as unknown[], error: null });

    // audit_logs.details is jsonb — filter by ->> text extraction
    const auditP = sb
      .from("audit_logs")
      .select("id, created_at, category, action, actor_id, actor_email, target_type, target_id, details, ip")
      .or(
        `details->>bid_cid.eq.${cid},details->>request_cid.eq.${cid},details->>cid.eq.${cid},target_id.eq.${cid}`,
      )
      .order("created_at", { ascending: true })
      .limit(200);

    const [failures, idem, audit] = await Promise.all([failuresP, idemP, auditP]);
    if (failures.error) throw new Error(`failures: ${failures.error.message}`);
    if ((idem as { error?: { message: string } }).error) {
      throw new Error(`idempotency: ${(idem as { error: { message: string } }).error.message}`);
    }
    if (audit.error) throw new Error(`audit: ${audit.error.message}`);

    const events: TraceEvent[] = [];

    for (const r of (failures.data ?? []) as Array<Record<string, unknown>>) {
      events.push({
        at: String(r.created_at),
        source: "bid_failure_log",
        kind: `${r.decision ?? "?"}:${r.rule ?? "?"}`,
        summary:
          (r.raw_message as string | null) ??
          `${r.kind ?? "failure"} (${r.code ?? "no-code"}${r.status != null ? "/" + r.status : ""})`,
        details: r as unknown as Json,
      });
    }

    const idemRows = (idem as { data: Array<Record<string, unknown>> | null }).data ?? [];
    for (const r of idemRows) {
      const completed = r.completed_at as string | null;
      events.push({
        at: String(r.created_at),
        source: "bid_idempotency",
        kind: completed ? "replay-hit" : "in-flight",
        summary: completed
          ? `Idempotent replay available (completed ${completed}). Result cached.`
          : "Idempotency key reserved; original attempt still in-flight.",
        details: r as unknown as Json,
      });
    }

    for (const r of (audit.data ?? []) as Array<Record<string, unknown>>) {
      events.push({
        at: String(r.created_at),
        source: "audit_logs",
        kind: `${r.category ?? "audit"}:${r.action ?? ""}`,
        summary: `${r.actor_email ?? r.actor_id ?? "system"} → ${r.target_type ?? ""} ${r.target_id ?? ""}`.trim(),
        details: r as unknown as Json,
      });
    }

    // If idempotency row exists, look up any resulting bid by id in result.bid_id
    let bidsCount = 0;
    for (const r of idemRows) {
      const result = (r.result ?? {}) as Record<string, unknown>;
      const bidId = (result.bid_id ?? result.id) as string | undefined;
      if (bidId && uuidRe.test(bidId)) {
        const { data: bid } = await sb
          .from("bids")
          .select("id, auction_id, bidder_id, amount, max_amount, is_auto, created_at")
          .eq("id", bidId)
          .maybeSingle();
        if (bid) {
          bidsCount++;
          events.push({
            at: String((bid as Record<string, unknown>).created_at),
            source: "bids",
            kind: "bid-accepted",
            summary: `Bid ${(bid as { amount: number }).amount} accepted on auction ${(bid as { auction_id: string }).auction_id}`,
            details: bid as unknown as Json,
          });
        }
      }
    }

    events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

    return {
      cid,
      events,
      counts: {
        failures: (failures.data ?? []).length,
        idempotency: idemRows.length,
        audit: (audit.data ?? []).length,
        bids: bidsCount,
      },
    };
  });
