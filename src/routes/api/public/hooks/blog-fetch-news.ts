import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { runBlogNewsFetch } from "@/lib/blog-news.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function authorize(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("Server not configured", { status: 500 });
  const header =
    request.headers.get("x-cron-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new Response("Unauthorized", { status: 401 });
  }
  return null;
}

export const Route = createFileRoute("/api/public/hooks/blog-fetch-news")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;
        try {
          const result = await runBlogNewsFetch("cron");
          return Response.json({ ok: true, ...result });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("blog-fetch-news error:", msg);
          await supabaseAdmin.from("platform_settings").upsert(
            [
              { key: "blog_news_last_run_at", value: new Date().toISOString() as unknown as import("@/integrations/supabase/types").Json },
              { key: "blog_news_last_status", value: { ok: false, error: msg } as unknown as import("@/integrations/supabase/types").Json },
            ],
            { onConflict: "key" },
          );
          return Response.json({ ok: false, error: msg }, { status: 500 });
        }
      },
    },
  },
});
