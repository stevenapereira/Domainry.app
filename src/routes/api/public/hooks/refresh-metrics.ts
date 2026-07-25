import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { refreshMetricsOverviewSnapshots } from "@/lib/metrics-overview.server";

function authorize(request: Request): Response | null {
  const expected = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? "";
  const provided = request.headers.get("apikey") ?? "";
  if (!expected) return new Response("Server not configured", { status: 500 });
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return new Response("Unauthorized", { status: 401 });
  return null;
}

export const Route = createFileRoute("/api/public/hooks/refresh-metrics")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;
        try {
          return Response.json(await refreshMetricsOverviewSnapshots());
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return Response.json({ ok: false, error: message }, { status: 500 });
        }
      },
    },
  },
});