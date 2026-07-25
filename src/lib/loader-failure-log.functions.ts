// Admin-only server functions for browsing persisted loader failures.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";

const listSchema = z.object({
  route: z.string().optional(),
  correlationId: z.string().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export type LoaderFailureRow = {
  id: string;
  route: string;
  correlationId: string;
  errorName: string | null;
  errorMessage: string | null;
  errorStack: string | null;
  durationMs: number | null;
  userAgent: string | null;
  url: string | null;
  createdAt: string;
};

export const listLoaderFailures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => listSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ rows: LoaderFailureRow[] }> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    // RLS: admins can read loader_failure_logs.
    let query = context.supabase
      .from("loader_failure_logs")
      .select(
        "id, route, correlation_id, error_name, error_message, error_stack, duration_ms, user_agent, url, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 100);
    if (data.route) query = query.eq("route", data.route);
    if (data.correlationId) query = query.ilike("correlation_id", `%${data.correlationId}%`);

    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return {
      rows: (rows ?? []).map((r) => ({
        id: r.id,
        route: r.route,
        correlationId: r.correlation_id,
        errorName: r.error_name,
        errorMessage: r.error_message,
        errorStack: r.error_stack,
        durationMs: r.duration_ms,
        userAgent: r.user_agent,
        url: r.url,
        createdAt: r.created_at,
      })),
    };
  });

// ---- Retention policy ---------------------------------------------------
// Old rows are auto-pruned nightly by pg_cron (`prune-loader-failure-logs`).
// Admins can view/adjust the retention window and trigger an ad-hoc prune.

const RETENTION_KEY = "loader_failure_logs_retention_days";

export const getLoaderFailureRetention = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ days: number }> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { data, error } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", RETENTION_KEY)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const raw = data?.value;
    const days = typeof raw === "number" ? raw : Number(raw ?? 30);
    return { days: Number.isFinite(days) && days >= 1 ? Math.floor(days) : 30 };
  });

export const setLoaderFailureRetention = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: unknown) =>
    z.object({ days: z.number().int().min(1).max(3650) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ days: number }> => {
    // RLS: admins can INSERT/UPDATE platform_settings.
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert({ key: RETENTION_KEY, value: data.days, updated_by: context.userId });
    if (error) throw new Error(error.message);
    return { days: data.days };
  });

export const pruneLoaderFailuresNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<{ deleted: number }> => {
    const { data, error } = await context.supabase.rpc("prune_loader_failure_logs");
    if (error) throw new Error(error.message);
    return { deleted: typeof data === "number" ? data : 0 };
  });
