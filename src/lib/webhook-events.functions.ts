import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type WebhookEventRow = {
  id: string;
  source: string;
  environment: string | null;
  event_id: string | null;
  event_type: string | null;
  status: string;
  error_message: string | null;
  listing_id: string | null;
  user_id: string | null;
  payload: string | null;
  created_at: string;
};

const listInput = z
  .object({
    status: z.string().optional(),
    event_type: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .optional()
  .default({});

export const listWebhookEvents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d))
  .handler(async ({ data, context }): Promise<WebhookEventRow[]> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    let q = context.supabase
      .from("webhook_events")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 100);
    if (data.status) q = q.eq("status", data.status);
    if (data.event_type) q = q.eq("event_type", data.event_type);
    const { data: rows, error } = await q;
    if (error) throw error;
    return (rows ?? []).map((r) => ({
      ...r,
      payload: r.payload == null ? null : JSON.stringify(r.payload),
    })) as WebhookEventRow[];

  });
