// Server-only audit log helper. Loaded inside handler bodies only.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type AuditCategory = "payment" | "security" | "content" | "admin";

export type AuditEntry = {
  category: AuditCategory;
  action: string;
  actor_id?: string | null;
  actor_email?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  details?: Record<string, unknown>;
  ip?: string | null;
  user_agent?: string | null;
};

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await supabaseAdmin.from("audit_logs").insert({
      category: entry.category,
      action: entry.action,
      actor_id: entry.actor_id ?? null,
      actor_email: entry.actor_email ?? null,
      target_type: entry.target_type ?? null,
      target_id: entry.target_id ?? null,
      details: (entry.details ?? {}) as never,
      ip: entry.ip ?? null,
      user_agent: entry.user_agent ?? null,
    });
  } catch (err) {
    // Never let audit failures break the caller.
    console.error("[audit] write failed", err);
  }
}
