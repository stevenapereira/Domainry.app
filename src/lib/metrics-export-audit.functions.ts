import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const schema = z.object({
  dataset: z.string().min(1).max(120),
  format: z.enum(["csv", "xlsx", "zip"]),
  filename: z.string().min(1).max(240),
  range_preset: z.string().max(40).optional().nullable(),
  range_from: z.string().max(60).optional().nullable(),
  range_to: z.string().max(60).optional().nullable(),
  event: z.string().max(120).optional().nullable(),
  query: z.string().max(240).optional().nullable(),
  row_count: z.number().int().nonnegative().optional().nullable(),
});

export const logMetricsExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: z.infer<typeof schema>) => schema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const { writeAudit } = await import("./audit.server");
    await writeAudit({
      category: "admin",
      action: "metrics_export",
      actor_id: context.userId,
      actor_email: (context.claims as { email?: string } | null)?.email ?? null,
      target_type: "metrics_dataset",
      target_id: data.dataset,
      details: {
        dataset: data.dataset,
        format: data.format,
        filename: data.filename,
        range: {
          preset: data.range_preset ?? null,
          from: data.range_from ?? null,
          to: data.range_to ?? null,
        },
        event: data.event ?? null,
        query: data.query ?? null,
        row_count: data.row_count ?? null,
      },
    });
    return { ok: true };
  });
