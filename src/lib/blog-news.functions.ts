import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";

export type BlogNewsStatus = {
  ok?: boolean;
  error?: string;
  inserted?: number;
  skipped?: number;
  sourceCount?: number;
  note?: string;
  autoPublished?: boolean;
};

export type BlogNewsSettings = {
  schedule: string;
  auto_publish: boolean;
  auto_regenerate: boolean;
  regenerate_prompt: string;
  queries: string[];
  last_run_at: string | null;
  last_status: BlogNewsStatus | null;
  scheduled: boolean;
  cron_schedule: string | null;
};

const DEFAULT_REGEN_PROMPT =
  "Rewrite the post to be more engaging and concise. Keep all citations intact and preserve the Sources list.";

function normalizeQueries(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((q) => String(q).trim()).filter((q) => q.length > 0);
  }
  if (typeof raw === "string" && raw.trim().length > 0) return [raw.trim()];
  return [];
}

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}

const HOOK_PATH = "/api/public/hooks/blog-fetch-news";

function projectHookUrl(): string {
  // Stable production URL for this project. Also works for cron in Postgres.
  const projectId = "48b16d74-b6e0-4c6c-9f26-1c6d86cd1306";
  return `https://project--${projectId}.lovable.app${HOOK_PATH}`;
}

export const getBlogNewsSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BlogNewsSettings> => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("platform_settings")
      .select("key,value")
      .in("key", [
        "blog_news_schedule",
        "blog_news_auto_publish",
        "blog_news_auto_regenerate",
        "blog_news_regenerate_prompt",
        "blog_news_query",
        "blog_news_last_run_at",
        "blog_news_last_status",
      ]);
    const map = new Map((rows ?? []).map((r) => [r.key, r.value]));

    const { data: jobRows } = await supabaseAdmin
      .schema("cron" as never)
      .from("job" as never)
      .select("jobname,schedule")
      .eq("jobname", "blog-fetch-news")
      .maybeSingle();
    const job = jobRows as { jobname: string; schedule: string } | null;

    return {
      schedule: (map.get("blog_news_schedule") as string | null) ?? "0 9 * * *",
      auto_publish: Boolean(map.get("blog_news_auto_publish") ?? false),
      auto_regenerate: Boolean(map.get("blog_news_auto_regenerate") ?? false),
      regenerate_prompt:
        (map.get("blog_news_regenerate_prompt") as string | null) ?? DEFAULT_REGEN_PROMPT,
      queries: (() => {
        const qs = normalizeQueries(map.get("blog_news_query"));
        return qs.length > 0 ? qs : ["domain names news industry trends"];
      })(),
      last_run_at: (map.get("blog_news_last_run_at") as string | null) ?? null,
      last_status: (map.get("blog_news_last_status") as unknown as BlogNewsStatus | null) ?? null,
      scheduled: Boolean(job),
      cron_schedule: job?.schedule ?? null,
    };
  });

const CRON_RE = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/;

const updateInput = z.object({
  schedule: z.string().regex(CRON_RE, "Must be a 5-field cron expression"),
  auto_publish: z.boolean(),
  auto_regenerate: z.boolean(),
  regenerate_prompt: z.string().max(2000),
  queries: z.array(z.string().min(3).max(300)).min(1).max(20),
  enabled: z.boolean(),
});

export const updateBlogNewsSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => updateInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const now = new Date().toISOString();
    const { error: upErr } = await supabaseAdmin.from("platform_settings").upsert(
      [
        { key: "blog_news_schedule", value: data.schedule as unknown as import("@/integrations/supabase/types").Json, updated_by: context.userId, updated_at: now },
        { key: "blog_news_auto_publish", value: data.auto_publish as unknown as import("@/integrations/supabase/types").Json, updated_by: context.userId, updated_at: now },
        { key: "blog_news_auto_regenerate", value: data.auto_regenerate as unknown as import("@/integrations/supabase/types").Json, updated_by: context.userId, updated_at: now },
        { key: "blog_news_regenerate_prompt", value: (data.regenerate_prompt.trim() || DEFAULT_REGEN_PROMPT) as unknown as import("@/integrations/supabase/types").Json, updated_by: context.userId, updated_at: now },
        { key: "blog_news_query", value: data.queries as unknown as import("@/integrations/supabase/types").Json, updated_by: context.userId, updated_at: now },
      ],
      { onConflict: "key" },
    );
    if (upErr) throw upErr;

    const secret = process.env.CRON_SECRET;
    if (!secret) throw new Error("CRON_SECRET not configured on the server");

    if (data.enabled) {
      const { error: rpcErr } = await supabaseAdmin.rpc("set_blog_news_cron", {
        p_schedule: data.schedule,
        p_url: projectHookUrl(),
        p_secret: secret,
      });
      if (rpcErr) throw rpcErr;
    } else {
      const { error: rpcErr } = await supabaseAdmin.rpc("unset_blog_news_cron");
      if (rpcErr) throw rpcErr;
    }

    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "blog_news.settings.update",
      actor_id: context.userId,
      target_type: "blog_news",
      details: {
        schedule: data.schedule,
        auto_publish: data.auto_publish,
        auto_regenerate: data.auto_regenerate,
        enabled: data.enabled,
        queries: data.queries,
      },
    });

    return { ok: true };
  });

export const runBlogNewsNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { runBlogNewsFetch } = await import("@/lib/blog-news.server");
    const result = await runBlogNewsFetch("manual");
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "blog_news.run_now",
      actor_id: context.userId,
      target_type: "blog_news",
      details: { inserted: result.inserted, skipped: result.skipped, sourceCount: result.sourceCount },
    });
    return result;
  });

export type BlogNewsRun = {
  id: string;
  status: "success" | "failed";
  triggered_by: string;
  inserted_count: number;
  skipped_count: number;
  source_count: number;
  duration_ms: number | null;
  error_message: string | null;
  details: string | null;
  created_at: string;
};

export const getBlogNewsRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BlogNewsRun[]> => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("blog_news_runs")
      .select("id,status,triggered_by,inserted_count,skipped_count,source_count,duration_ms,error_message,details,created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []).map((r) => ({
      ...r,
      status: r.status as "success" | "failed",
      details: r.details == null ? null : JSON.stringify(r.details),
    })) as BlogNewsRun[];
  });

export type BlogNewsFailure = {
  id: string;
  created_at: string;
  triggered_by: string;
  error_message: string | null;
};

export const getRecentBlogNewsFailures = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BlogNewsFailure[]> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    const { data: isAuditor } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "auditor" });
    if (!isAdmin && !isAuditor) return [];
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from("blog_news_runs")
      .select("id,created_at,triggered_by,error_message")
      .eq("status", "failed")
      .eq("triggered_by", "cron")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5);
    if (error) throw error;
    return (data ?? []) as BlogNewsFailure[];
  });

const regenerateInput = z.object({
  id: z.string().uuid(),
  instructions: z.string().max(2000).optional().default(""),
});

export const adminRegenerateDraft = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => regenerateInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { regenerateDraftPost } = await import("@/lib/blog-news.server");
    const result = await regenerateDraftPost(data.id, data.instructions ?? "");
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "blog_news.regenerate_draft",
      actor_id: context.userId,
      target_type: "blog_post",
      target_id: data.id,
      details: { instructions: data.instructions ?? "" },
    });
    return result;
  });

const togglePauseInput = z.object({ id: z.string().uuid(), paused: z.boolean() });

export const toggleDraftAutoRegen = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => togglePauseInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("blog_posts")
      .update({ auto_regen_paused: data.paused })
      .eq("id", data.id);
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: data.paused ? "blog_news.auto_regen.pause" : "blog_news.auto_regen.resume",
      actor_id: context.userId,
      target_type: "blog_post",
      target_id: data.id,
      details: { paused: data.paused },
    });
    return { ok: true };
  });

export const runAutoRegenerateNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("platform_settings")
      .select("value")
      .eq("key", "blog_news_regenerate_prompt")
      .maybeSingle();
    const prompt =
      ((row?.value as string | null) ?? "").trim() || DEFAULT_REGEN_PROMPT;
    const { runAutoRegenerateDrafts } = await import("@/lib/blog-news.server");
    const result = await runAutoRegenerateDrafts(prompt);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "blog_news.auto_regen.run_now",
      actor_id: context.userId,
      target_type: "blog_news",
      details: result,
    });
    return result;
  });




