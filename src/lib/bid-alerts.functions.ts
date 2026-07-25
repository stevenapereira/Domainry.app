import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { BID_RLS_AUDIT_ACTION } from "@/lib/bid-alerts.server";

export type BidRlsAlertRow = {
  id: string;
  created_at: string;
  actor_id: string | null;
  actor_email: string | null;
  target_id: string | null;
  details: string | null;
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
    limit: z.number().int().min(1).max(200).optional(),
    since: z.string().datetime().optional(),
  })
  .optional()
  .default({});

export const listBidRlsAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdminOrAuditor(context as never);
    const limit = data.limit ?? 50;
    let q = context.supabase
      .from("audit_logs")
      .select("id, created_at, actor_id, actor_email, target_id, details", { count: "exact" })
      .eq("action", BID_RLS_AUDIT_ACTION)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (data.since) q = q.gt("created_at", data.since);
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    const list = (rows ?? []) as unknown as Array<Record<string, unknown>>;
    const mapped: BidRlsAlertRow[] = list.map((r) => ({
      id: String(r.id),
      created_at: String(r.created_at),
      actor_id: (r.actor_id as string | null) ?? null,
      actor_email: (r.actor_email as string | null) ?? null,
      target_id: (r.target_id as string | null) ?? null,
      details: r.details == null ? null : JSON.stringify(r.details),
    }));
    return { rows: mapped, total: count ?? mapped.length };
  });

export const countBidRlsAlertsSince = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ since: z.string().datetime().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdminOrAuditor(context as never);
    let q = context.supabase
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .eq("action", BID_RLS_AUDIT_ACTION);
    if (data.since) q = q.gt("created_at", data.since);
    const { count, error } = await q;
    if (error) throw new Error(error.message);
    return { count: count ?? 0 };
  });
