import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createHash } from "crypto";

const bodySchema = z.object({
  sid: z.string().uuid(),
  domain: z.string().min(1).max(253),
  registrar: z.string().max(64).nullable().optional(),
  dropped_domain_id: z.string().uuid().nullable().optional(),
  target_url: z.string().url().max(2048),
  referrer: z.string().max(2048).nullable().optional(),
});

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

async function resolveUserId(authHeader: string | null): Promise<string | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  try {
    const url = process.env.SUPABASE_URL!;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
          h.set("apikey", key);
          return fetch(input, { ...init, headers: h });
        },
      },
    });
    const { data, error } = await client.auth.getUser(token);
    if (error) return null;
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/public/hooks/drop-click")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let payload: unknown;
        try {
          payload = await request.json();
        } catch {
          return new Response("Bad request", { status: 400 });
        }
        const parsed = bodySchema.safeParse(payload);
        if (!parsed.success) return new Response("Invalid body", { status: 400 });

        const userId = await resolveUserId(request.headers.get("authorization"));
        const ip =
          request.headers.get("cf-connecting-ip") ??
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          null;
        const ua = request.headers.get("user-agent")?.slice(0, 512) ?? null;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin.from("drop_clicks").insert({
          id: parsed.data.sid,
          user_id: userId,
          dropped_domain_id: parsed.data.dropped_domain_id ?? null,
          domain: parsed.data.domain,
          registrar: parsed.data.registrar ?? null,
          target_url: parsed.data.target_url,
          referrer: parsed.data.referrer ?? null,
          user_agent: ua,
          ip_hash: hashIp(ip),
        });
        // Ignore duplicate sid (idempotent) — the click still counts once.
        if (error && !/duplicate key/i.test(error.message)) {
          return new Response("Store failed", { status: 500 });
        }
        return Response.json({ ok: true });
      },
    },
  },
});
