import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { runCzdsImportCore } from "@/lib/czds-import.functions";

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

export const Route = createFileRoute("/api/public/hooks/czds-import")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: setting } = await supabaseAdmin
            .from("platform_settings")
            .select("value")
            .eq("key", "czds_import_config")
            .maybeSingle();
          const cfg = (setting?.value ?? {}) as { enabled?: boolean };
          if (cfg.enabled !== true) {
            return Response.json({ ok: true, skipped: "disabled" });
          }
          const result = await runCzdsImportCore({
            triggeredBy: null,
            triggerLabel: "Scheduled cron",
          });
          return Response.json(result);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("czds-import hook error:", msg);
          return Response.json({ ok: false, error: msg }, { status: 500 });
        }
      },
    },
  },
});
