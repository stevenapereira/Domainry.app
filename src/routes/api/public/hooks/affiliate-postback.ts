import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { timingSafeEqual, createHash } from "crypto";

// Registrar affiliate postback endpoint.
//
// Registrars (Dynadot, Sedo, GoDaddy, etc.) call this URL from their
// affiliate program to confirm a sale we drove. The click id we appended as
// `sid=<uuid>` on the outbound URL is echoed back here as `sid`.
//
// Configure the postback URL in the registrar's affiliate dashboard as:
//   https://domainry.app/api/public/hooks/affiliate-postback
//     ?secret=<AFFILIATE_POSTBACK_SECRET>
//     &registrar=dynadot
//     &sid={SUBID}
//     &amount={AMOUNT}          (dollars or cents — send `amount_is_cents=1` if cents)
//     &currency=USD
//     &external_ref={ORDERID}
//
// Also accepts POST with JSON body containing the same fields.

const querySchema = z.object({
  secret: z.string().min(20),
  sid: z.string().uuid().optional(),
  registrar: z.string().max(64).optional(),
  external_ref: z.string().max(128).optional(),
  amount: z.string().optional(),
  amount_is_cents: z.string().optional(),
  currency: z.string().max(8).optional(),
});

type Parsed = z.infer<typeof querySchema>;

type LogEntry = {
  method: string;
  url: string;
  ip_hash: string | null;
  user_agent: string | null;
  raw_query: Record<string, string>;
  raw_body: string | null;
  parsed_params: Record<string, unknown> | null;
  sid: string | null;
  registrar: string | null;
  external_ref: string | null;
  amount_cents: number | null;
  currency: string | null;
  status: "ok" | "duplicate" | "unauthorized" | "invalid_params" | "missing_identifier" | "not_configured" | "update_failed";
  error: string | null;
  http_status: number;
  matched_count: number;
  idempotency_key: string | null;
};

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function toCents(amount: string | undefined, isCentsFlag: string | undefined): number | null {
  if (!amount) return null;
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) return null;
  const isCents = isCentsFlag === "1" || isCentsFlag === "true";
  return Math.round(isCents ? n : n * 100);
}

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

function redact(obj: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = k.toLowerCase() === "secret" ? "***" : v;
  }
  return out;
}

async function writeLog(entry: LogEntry): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("affiliate_postback_logs").insert(entry as never);
  } catch {
    /* swallow — never let logging break the postback response */
  }
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawQuery: Record<string, string> = {};
  url.searchParams.forEach((v, k) => (rawQuery[k] = v));

  const ip = request.headers.get("cf-connecting-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? null;

  const base: Omit<LogEntry, "status" | "error" | "http_status" | "matched_count" | "parsed_params" | "sid" | "registrar" | "external_ref" | "amount_cents" | "currency" | "idempotency_key"> = {
    method: request.method,
    url: request.url,
    ip_hash: hashIp(ip),
    user_agent: request.headers.get("user-agent"),
    raw_query: redact(rawQuery),
    raw_body: null,
  };

  const secret = process.env.AFFILIATE_POSTBACK_SECRET;
  if (!secret) {
    const entry: LogEntry = { ...base, parsed_params: null, sid: null, registrar: null, external_ref: null, amount_cents: null, currency: null, idempotency_key: null, status: "not_configured", error: "AFFILIATE_POSTBACK_SECRET not set", http_status: 500, matched_count: 0 };
    await writeLog(entry);
    return new Response("Not configured", { status: 500 });
  }

  // Merge query + body
  const merged: Record<string, string> = { ...rawQuery };
  let rawBody: string | null = null;
  if (request.method === "POST") {
    const ctype = request.headers.get("content-type") ?? "";
    try {
      rawBody = await request.text();
      if (ctype.includes("application/json") && rawBody) {
        const body = JSON.parse(rawBody) as Record<string, unknown>;
        for (const [k, v] of Object.entries(body)) if (v != null) merged[k] = String(v);
      } else if (ctype.includes("application/x-www-form-urlencoded") && rawBody) {
        new URLSearchParams(rawBody).forEach((v, k) => (merged[k] = v));
      }
    } catch {
      /* ignore body parse errors — query params still usable */
    }
  }
  base.raw_body = rawBody && rawBody.length > 4000 ? rawBody.slice(0, 4000) + "…" : rawBody;

  const parseResult = querySchema.safeParse(merged);
  if (!parseResult.success) {
    const entry: LogEntry = { ...base, parsed_params: null, sid: null, registrar: null, external_ref: null, amount_cents: null, currency: null, idempotency_key: null, status: "invalid_params", error: parseResult.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "), http_status: 400, matched_count: 0 };
    await writeLog(entry);
    return new Response("Invalid params", { status: 400 });
  }
  const params: Parsed = parseResult.data;

  const parsedForLog = { ...params, secret: "***" };
  const cents = toCents(params.amount, params.amount_is_cents);
  // Idempotency key: prefer sid (unique per click), fall back to registrar+external_ref.
  const idempotencyKey = params.sid
    ? `sid:${params.sid}`
    : (params.external_ref ? `ref:${params.registrar ?? "*"}:${params.external_ref}` : null);
  const commonFields = {
    parsed_params: parsedForLog,
    sid: params.sid ?? null,
    registrar: params.registrar ?? null,
    external_ref: params.external_ref ?? null,
    amount_cents: cents,
    currency: params.currency ?? null,
    idempotency_key: idempotencyKey,
  };

  if (!safeEq(params.secret, secret)) {
    const entry: LogEntry = { ...base, ...commonFields, status: "unauthorized", error: "Bad secret", http_status: 401, matched_count: 0 };
    await writeLog(entry);
    return new Response("Unauthorized", { status: 401 });
  }

  if (!params.sid && !params.external_ref) {
    const entry: LogEntry = { ...base, ...commonFields, status: "missing_identifier", error: "Missing sid or external_ref", http_status: 400, matched_count: 0 };
    await writeLog(entry);
    return new Response("Missing sid or external_ref", { status: 400 });
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Idempotency check: has this key already been recorded as ok?
  if (idempotencyKey) {
    const { data: prior } = await supabaseAdmin
      .from("affiliate_postback_logs")
      .select("id, matched_count, created_at")
      .eq("idempotency_key", idempotencyKey)
      .eq("status", "ok")
      .limit(1)
      .maybeSingle();
    if (prior) {
      const entry: LogEntry = { ...base, ...commonFields, status: "duplicate", error: `Already recorded at ${prior.created_at}`, http_status: 200, matched_count: prior.matched_count ?? 0 };
      await writeLog(entry);
      return Response.json({ ok: true, duplicate: true, matched: prior.matched_count ?? 0, first_seen_at: prior.created_at });
    }
  }

  // Only update clicks that have not already been converted — prevents
  // double-counting even if two postbacks race past the idempotency check.
  let query = supabaseAdmin.from("drop_clicks").update({
    converted: true,
    converted_at: new Date().toISOString(),
    conversion_amount_cents: cents,
    conversion_currency: params.currency ?? "USD",
    conversion_external_ref: params.external_ref ?? null,
    conversion_meta: { source: "postback", raw: rawQuery },
  }).eq("converted", false).select("id");

  if (params.sid) {
    query = query.eq("id", params.sid);
  } else if (params.external_ref && params.registrar) {
    query = query.eq("registrar", params.registrar).eq("conversion_external_ref", params.external_ref);
  } else if (params.external_ref) {
    query = query.eq("conversion_external_ref", params.external_ref);
  }

  const { data, error } = await query;
  if (error) {
    const entry: LogEntry = { ...base, ...commonFields, status: "update_failed", error: error.message, http_status: 500, matched_count: 0 };
    await writeLog(entry);
    return new Response(`Update failed: ${error.message}`, { status: 500 });
  }

  const matched = data?.length ?? 0;
  const entry: LogEntry = { ...base, ...commonFields, status: "ok", error: matched === 0 ? "No matching unconverted click" : null, http_status: 200, matched_count: matched };
  const { error: insertErr } = await (async () => {
    try {
      const { supabaseAdmin: sa } = await import("@/integrations/supabase/client.server");
      return await sa.from("affiliate_postback_logs").insert(entry as never);
    } catch (e) {
      return { error: e as Error };
    }
  })();
  // Unique index on (idempotency_key) where status='ok' catches races: if a
  // concurrent request wrote first, our insert fails and we return duplicate.
  if (insertErr && /duplicate key|uniq_affiliate_postback_ok_key/i.test(String((insertErr as { message?: string }).message ?? ""))) {
    return Response.json({ ok: true, duplicate: true, matched });
  }
  return Response.json({ ok: true, matched });
}


export const Route = createFileRoute("/api/public/hooks/affiliate-postback")({
  server: {
    handlers: {
      GET: async ({ request }) => handle(request),
      POST: async ({ request }) => handle(request),
    },
  },
});
