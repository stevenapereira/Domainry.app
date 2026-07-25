import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { z } from "zod";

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

const BodySchema = z.object({
  action: z.enum(["activate", "deactivate"]),
  limit: z.number().int().min(1).max(24).optional(),
  duration_days: z.number().int().min(1).max(30).optional(),
});

export const Route = createFileRoute("/api/public/hooks/drops-takeover")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;
        let body: z.infer<typeof BodySchema>;
        try {
          body = BodySchema.parse(await request.json());
        } catch (e) {
          return Response.json(
            { ok: false, error: e instanceof Error ? e.message : "Invalid body" },
            { status: 400 },
          );
        }
        try {
          const [{ supabaseAdmin }, takeover] = await Promise.all([
            import("@/integrations/supabase/client.server"),
            import("@/lib/homepage-banner-takeover.server"),
          ]);
          if (body.action === "activate") {
            const result = await takeover.runTakeoverActivate(supabaseAdmin, {
              limit: body.limit ?? 12,
              duration_days: body.duration_days ?? 7,
              actor_id: null,
              source: "schedule",
            });
            return Response.json({ ok: true, ...result });
          }
          const result = await takeover.runTakeoverDeactivate(supabaseAdmin, {
            actor_id: null,
            source: "schedule",
          });
          return Response.json({ ok: true, ...result });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("drops-takeover hook error:", msg);
          return Response.json({ ok: false, error: msg }, { status: 500 });
        }
      },
    },
  },
});
