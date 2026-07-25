// Generic "undo" server function. Reverses any admin action captured
// in `audit_logs` that ships a `before` (or reversible) snapshot in its
// details payload. Powers the Revert button on /admin/audit and toast
// Undo affordances after admin mutations.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";

export const REVERTIBLE_ACTIONS = new Set<string>([
  "faq.update",
  "faq.create",
  "faq.delete",
  "faq.reorder",
  "drop.style.set",
  "drop.style.bulk",
  "category_def.upsert",
  "category_def.delete",
  "category_def.reset",
]);

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!data) throw new Error("Forbidden");
}

export const revertAuditAction = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ auditLogId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { writeAudit } = await import("@/lib/audit.server");

    // RLS: admins can read audit_logs (see audit_logs policies).
    const { data: log, error: logErr } = await context.supabase
      .from("audit_logs")
      .select("id, action, target_type, target_id, details")
      .eq("id", data.auditLogId)
      .maybeSingle();
    if (logErr) throw logErr;
    if (!log) throw new Error("Audit entry not found");
    if (!REVERTIBLE_ACTIONS.has(log.action)) {
      throw new Error(`Action "${log.action}" is not revertible`);
    }

    const details = (log.details ?? {}) as Record<string, any>;
    let summary = "";

    switch (log.action) {
      // ---------- FAQs ----------
      case "faq.update": {
        if (!log.target_id) throw new Error("Missing FAQ id");
        const changed = (details.changed ?? {}) as Record<string, { from: unknown; to: unknown }>;
        const allowed = ["question", "answer", "sort_order", "published"] as const;
        const revertRow: Record<string, unknown> = {};
        for (const k of allowed) if (k in changed) revertRow[k] = changed[k].from;
        if (!Object.keys(revertRow).length) throw new Error("Nothing to revert");
        const { error } = await context.supabase
          .from("faqs")
          .update(revertRow as never)
          .eq("id", log.target_id);
        if (error) throw error;
        summary = `Reverted ${Object.keys(revertRow).length} field(s) on FAQ`;
        break;
      }
      case "faq.create": {
        if (!log.target_id) throw new Error("Missing FAQ id");
        const { error } = await context.supabase.from("faqs").delete().eq("id", log.target_id);
        if (error) throw error;
        summary = "Deleted the created FAQ";
        break;
      }
      case "faq.delete": {
        const before = details.before as Record<string, unknown> | null;
        if (!before || !log.target_id) throw new Error("Missing snapshot to restore");
        const { error } = await context.supabase
          .from("faqs")
          .insert({ id: log.target_id, ...before } as never);
        if (error) throw error;
        summary = "Restored the deleted FAQ";
        break;
      }
      case "faq.reorder": {
        const from = (details.from ?? []) as string[];
        if (!from.length) throw new Error("No prior order to restore");
        for (let i = 0; i < from.length; i++) {
          const { error } = await context.supabase
            .from("faqs")
            .update({ sort_order: (i + 1) * 10 })
            .eq("id", from[i]);
          if (error) throw error;
        }
        summary = `Restored order of ${from.length} FAQ(s)`;
        break;
      }

      // ---------- Dropped-domain style overrides ----------
      case "drop.style.set": {
        if (!log.target_id) throw new Error("Missing domain id");
        const before = (details.before ?? null) as unknown;
        const { error } = await context.supabase
          .from("dropped_domains")
          .update({ style_override: before as never })
          .eq("id", log.target_id);
        if (error) throw error;
        summary = `Restored style for ${details.domain ?? "domain"}`;
        break;
      }
      case "drop.style.bulk": {
        const before = (details.before ?? {}) as Record<string, unknown>;
        const ids = Object.keys(before);
        if (!ids.length) throw new Error("No snapshot to restore");
        for (const id of ids) {
          const { error } = await context.supabase
            .from("dropped_domains")
            .update({ style_override: (before[id] ?? null) as never })
            .eq("id", id);
          if (error) throw error;
        }
        summary = `Restored styles for ${ids.length} domain(s)`;
        break;
      }

      // ---------- Category definitions ----------
      case "category_def.upsert": {
        const key = log.target_id;
        if (!key) throw new Error("Missing category key");
        const before = details.before as Record<string, unknown> | null;
        if (!before) {
          const { error } = await context.supabase
            .from("domain_category_defs")
            .delete()
            .eq("key", key);
          if (error) throw error;
          summary = `Deleted newly created category "${key}"`;
        } else {
          const { error } = await context.supabase
            .from("domain_category_defs")
            .upsert(before as never, { onConflict: "key" });
          if (error) throw error;
          summary = `Restored previous category "${key}"`;
        }
        break;
      }
      case "category_def.delete": {
        const before = details.before as Record<string, unknown> | null;
        if (!before) throw new Error("No snapshot to restore");
        const { error } = await context.supabase
          .from("domain_category_defs")
          .insert(before as never);
        if (error) throw error;
        summary = `Restored deleted category "${log.target_id}"`;
        break;
      }
      case "category_def.reset": {
        const before = (details.before ?? []) as Array<Record<string, unknown>>;
        if (!before.length) throw new Error("No snapshot to restore");
        // Wipe current, then restore prior set.
        const { error: delErr } = await context.supabase
          .from("domain_category_defs")
          .delete()
          .neq("key", "__never__");
        if (delErr) throw delErr;
        const { error: insErr } = await context.supabase
          .from("domain_category_defs")
          .insert(before as never);
        if (insErr) throw insErr;
        summary = `Restored ${before.length} category definition(s)`;
        break;
      }

      default:
        throw new Error(`No revert handler for ${log.action}`);
    }

    await writeAudit({
      category: "content",
      action: `${log.action}.revert`,
      actor_id: context.userId,
      target_type: log.target_type,
      target_id: log.target_id,
      details: { reverted_audit_id: log.id, summary },
    });
    return { ok: true, summary };
  });
