import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import { z } from "zod";

const inputSchema = z.object({
  logIds: z.array(z.string().uuid()).max(500).optional(),
  lookbackDays: z.number().int().min(1).max(365).default(90),
});

export type ReconcileOutcome = {
  log_id: string;
  outcome: "matched" | "already_converted" | "no_click_found" | "not_unmatched" | "error";
  matched_click_id: string | null;
  matched_by: "sid" | "registrar_external_ref" | "external_ref" | null;
  message: string | null;
};

export type ReconcileResult = {
  scanned: number;
  matched: number;
  already: number;
  missing: number;
  errored: number;
  outcomes: ReconcileOutcome[];
};

export const reconcileUnmatchedPostbacks = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: unknown) => inputSchema.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<ReconcileResult> => {
    const { data: isAdmin, error: roleErr } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (roleErr) throw new Error(roleErr.message);
    if (!isAdmin) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Load candidate logs: either explicitly provided IDs, or unmatched ok
    // postbacks within the lookback window.
    let q = supabaseAdmin
      .from("affiliate_postback_logs")
      .select("id, sid, registrar, external_ref, amount_cents, currency, matched_count, status, created_at, raw_query");

    if (data.logIds && data.logIds.length > 0) {
      q = q.in("id", data.logIds);
    } else {
      const since = new Date(Date.now() - data.lookbackDays * 86400_000).toISOString();
      q = q.eq("status", "ok").eq("matched_count", 0).gte("created_at", since).limit(500);
    }

    const { data: logs, error: logsErr } = await q;
    if (logsErr) throw new Error(logsErr.message);

    const outcomes: ReconcileOutcome[] = [];
    let matched = 0, already = 0, missing = 0, errored = 0;

    for (const log of logs ?? []) {
      // Guard: only reconcile logs that are actually unmatched ok records
      if (log.status !== "ok" || (log.matched_count ?? 0) > 0) {
        outcomes.push({
          log_id: log.id, outcome: "not_unmatched", matched_click_id: null,
          matched_by: null, message: `status=${log.status}, matched=${log.matched_count ?? 0}`,
        });
        continue;
      }

      // Try match strategies in order of specificity
      let clickId: string | null = null;
      let matchedBy: ReconcileOutcome["matched_by"] = null;
      let clickAlreadyConverted = false;

      // 1) sid -> click.id
      if (log.sid) {
        const { data: click, error } = await supabaseAdmin
          .from("drop_clicks")
          .select("id, converted")
          .eq("id", log.sid)
          .maybeSingle();
        if (error) {
          outcomes.push({ log_id: log.id, outcome: "error", matched_click_id: null, matched_by: null, message: error.message });
          errored++;
          continue;
        }
        if (click) { clickId = click.id; matchedBy = "sid"; clickAlreadyConverted = click.converted; }
      }

      // 2) registrar + external_ref (latest matching click)
      if (!clickId && log.external_ref && log.registrar) {
        const { data: click } = await supabaseAdmin
          .from("drop_clicks")
          .select("id, converted")
          .eq("registrar", log.registrar)
          .eq("conversion_external_ref", log.external_ref)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (click) { clickId = click.id; matchedBy = "registrar_external_ref"; clickAlreadyConverted = click.converted; }
      }

      // 3) external_ref alone
      if (!clickId && log.external_ref) {
        const { data: click } = await supabaseAdmin
          .from("drop_clicks")
          .select("id, converted")
          .eq("conversion_external_ref", log.external_ref)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (click) { clickId = click.id; matchedBy = "external_ref"; clickAlreadyConverted = click.converted; }
      }

      if (!clickId) {
        outcomes.push({ log_id: log.id, outcome: "no_click_found", matched_click_id: null, matched_by: null, message: null });
        missing++;
        continue;
      }

      if (clickAlreadyConverted) {
        // Just refresh the log's matched_count so the dashboard shows it as matched.
        await supabaseAdmin
          .from("affiliate_postback_logs")
          .update({ matched_count: 1, error: `Reconciled to already-converted click ${clickId} via ${matchedBy}` })
          .eq("id", log.id);
        outcomes.push({ log_id: log.id, outcome: "already_converted", matched_click_id: clickId, matched_by: matchedBy, message: null });
        already++;
        continue;
      }

      // Mark click converted using the log's amount/currency/external_ref
      const { error: updErr } = await supabaseAdmin
        .from("drop_clicks")
        .update({
          converted: true,
          converted_at: log.created_at,
          conversion_amount_cents: log.amount_cents,
          conversion_currency: log.currency ?? "USD",
          conversion_external_ref: log.external_ref,
          conversion_meta: { source: "reconcile", log_id: log.id, matched_by: matchedBy, raw: log.raw_query },
        })
        .eq("id", clickId)
        .eq("converted", false); // guard against races
      if (updErr) {
        outcomes.push({ log_id: log.id, outcome: "error", matched_click_id: clickId, matched_by: matchedBy, message: updErr.message });
        errored++;
        continue;
      }

      await supabaseAdmin
        .from("affiliate_postback_logs")
        .update({ matched_count: 1, error: `Reconciled to click ${clickId} via ${matchedBy}` })
        .eq("id", log.id);

      outcomes.push({ log_id: log.id, outcome: "matched", matched_click_id: clickId, matched_by: matchedBy, message: null });
      matched++;
    }

    return {
      scanned: logs?.length ?? 0,
      matched, already, missing, errored,
      outcomes,
    };
  });
