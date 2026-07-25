import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type BidFailureRow = {
  id: string;
  created_at: string;
  source: string;
  auction_id: string | null;
  actor_id: string | null;
  bid_cid: string | null;
  request_cid: string | null;
  decision: string;
  rule: string;
  rule_detail: string | null;
  kind: string | null;
  code: string | null;
  status: number | null;
  raw_message: string | null;
};

async function assertAdminOrAuditor(context: {
  supabase: { rpc: (n: string, p: Record<string, unknown>) => Promise<{ data: unknown }> };
  userId: string;
}): Promise<void> {
  const [{ data: isAdmin }, { data: isAuditor }] = await Promise.all([
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" }),
  ]);
  if (!isAdmin && !isAuditor) throw new Error("Forbidden");
}

const listInput = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
    auctionId: z.string().uuid().optional(),
    actorId: z.string().uuid().optional(),
    decision: z.enum(["retry", "fail-fast"]).optional(),
    rule: z.string().min(1).max(64).optional(),
    since: z.string().datetime().optional(),
  })
  .optional()
  .default({});

export const listBidFailures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdminOrAuditor(context as never);
    const limit = data.limit ?? 100;
    let q = context.supabase
      .from("bid_failure_log")
      .select(
        "id, created_at, source, auction_id, actor_id, bid_cid, request_cid, decision, rule, rule_detail, kind, code, status, raw_message",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .limit(limit);
    if (data.auctionId) q = q.eq("auction_id", data.auctionId);
    if (data.actorId) q = q.eq("actor_id", data.actorId);
    if (data.decision) q = q.eq("decision", data.decision);
    if (data.rule) q = q.eq("rule", data.rule);
    if (data.since) q = q.gt("created_at", data.since);
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return { rows: (rows ?? []) as BidFailureRow[], total: count ?? (rows?.length ?? 0) };
  });
