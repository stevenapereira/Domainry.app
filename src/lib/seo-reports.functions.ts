import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createStripeClient, getStripeErrorMessage, type StripeEnv } from "@/lib/stripe.server";
import type { Database } from "@/integrations/supabase/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SeoTeaser = {
  domain: string;
  authorityScore: number;
  estMonthlyTraffic: number;
  organicKeywords: number;
  backlinks: number;
  referringDomains: number;
  topKeywordPreview: string;
  source: "sample" | "semrush";
  sampleDisclaimer: string | null;
};

export type SeoFullReport = SeoTeaser & {
  keywords: Array<{ keyword: string; position: number; volume: number; cpc: number }>;
  backlinkProfile: {
    follow: number;
    nofollow: number;
    topReferrers: Array<{ domain: string; authorityScore: number; links: number }>;
  };
  trend: Array<{ month: string; traffic: number; keywords: number }>;
  generatedAt: string;
};

// ---------------------------------------------------------------------------
// Deterministic sample data (used until Semrush connector is enabled)
// ---------------------------------------------------------------------------

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function seedNumber(seed: number, min: number, max: number): number {
  const r = rng(seed)();
  return Math.round(min + r * (max - min));
}

function tldMultiplier(domain: string): number {
  const tld = domain.split(".").pop()?.toLowerCase() ?? "com";
  if (tld === "com") return 1.4;
  if (["ai", "io", "co"].includes(tld)) return 1.2;
  if (["net", "org"].includes(tld)) return 1.0;
  return 0.65;
}

function buildTeaser(domain: string): SeoTeaser {
  const d = domain.trim().toLowerCase();
  const seed = hash(d);
  const mult = tldMultiplier(d);
  const authority = Math.min(88, Math.max(6, seedNumber(seed, 12, 68)));
  const traffic = Math.round(seedNumber(seed + 1, 40, 12000) * mult);
  const keywords = Math.round(seedNumber(seed + 2, 25, 3500) * mult);
  const backlinks = Math.round(seedNumber(seed + 3, 8, 9800) * mult);
  const refDomains = Math.max(3, Math.round(backlinks / seedNumber(seed + 4, 3, 15)));
  const sld = d.split(".")[0]?.replace(/[^a-z0-9]/g, "") || d;
  const topKeywordPreview = `${sld} ${["reviews", "login", "pricing", "guide", "vs"][seed % 5]}`;
  return {
    domain: d,
    authorityScore: authority,
    estMonthlyTraffic: traffic,
    organicKeywords: keywords,
    backlinks,
    referringDomains: refDomains,
    topKeywordPreview,
    source: "sample",
    sampleDisclaimer:
      "Sample projection based on domain characteristics. Live Semrush data becomes available once the Semrush connector is enabled.",
  };
}

function buildFullReport(domain: string): SeoFullReport {
  const teaser = buildTeaser(domain);
  const seed = hash(domain + ":full");
  const r = rng(seed);
  const sld = domain.split(".")[0]?.replace(/[^a-z0-9]/g, "") || domain;
  const stems = [sld, `${sld} app`, `${sld} pricing`, `${sld} alternative`, `${sld} login`, `${sld} review`, `best ${sld}`, `${sld} vs`, `${sld} guide`, `${sld} download`, `${sld} api`, `${sld} demo`, `${sld} careers`, `is ${sld} legit`, `${sld} discount`];
  const keywords = stems.slice(0, 15).map((keyword, i) => ({
    keyword,
    position: Math.max(1, Math.round(1 + r() * (12 + i))),
    volume: Math.round(50 + r() * 8000),
    cpc: Math.round(r() * 800) / 100,
  }));
  const topReferrers = Array.from({ length: 8 }).map((_, i) => {
    const hostSeed = Math.floor(r() * 1e6);
    return {
      domain: `${["blog", "news", "wiki", "hub", "site", "post", "docs", "index"][i]}${hostSeed % 90 + 10}.com`,
      authorityScore: Math.max(20, Math.round(30 + r() * 55)),
      links: Math.max(1, Math.round(1 + r() * 40)),
    };
  });
  const follow = Math.round(teaser.backlinks * (0.55 + r() * 0.3));
  const trend = Array.from({ length: 12 }).map((_, i) => {
    const d = new Date();
    d.setMonth(d.getMonth() - (11 - i));
    const drift = 0.75 + r() * 0.6;
    return {
      month: d.toISOString().slice(0, 7),
      traffic: Math.round(teaser.estMonthlyTraffic * drift),
      keywords: Math.round(teaser.organicKeywords * (0.7 + r() * 0.5)),
    };
  });
  return {
    ...teaser,
    keywords,
    backlinkProfile: { follow, nofollow: Math.max(0, teaser.backlinks - follow), topReferrers },
    trend,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Public price + teaser
// ---------------------------------------------------------------------------

function serverPublicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

async function readPriceCents(): Promise<number> {
  try {
    const sb = serverPublicClient();
    const { data } = await sb.from("platform_settings").select("value").eq("key", "seo_report_price_cents").maybeSingle();
    const raw = (data as { value: unknown } | null)?.value;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 900;
  } catch {
    return 900;
  }
}

const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i, "Invalid domain");

export const getSeoTeaser = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ domain: domainSchema }).parse(d))
  .handler(async ({ data }): Promise<{ teaser: SeoTeaser; priceCents: number; currency: string }> => {
    const [priceCents] = await Promise.all([readPriceCents()]);
    return { teaser: buildTeaser(data.domain), priceCents, currency: "usd" };
  });

// ---------------------------------------------------------------------------
// Owned report lookup
// ---------------------------------------------------------------------------

export const getMySeoReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ domain: domainSchema }).parse(d))
  .handler(async ({ data, context }): Promise<{ owned: boolean; report: SeoFullReport | null; purchasedAt: string | null }> => {
    const { data: row } = await context.supabase
      .from("seo_reports")
      .select("full_report, purchased_at")
      .eq("buyer_id", context.userId)
      .ilike("domain", data.domain)
      .order("purchased_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!row) return { owned: false, report: null, purchasedAt: null };
    return {
      owned: true,
      report: (row.full_report as unknown as SeoFullReport) ?? buildFullReport(data.domain),
      purchasedAt: (row.purchased_at as unknown as string) ?? null,
    };
  });

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------

const startInput = z.object({
  domain: domainSchema,
  listing_id: z.string().uuid().optional(),
  environment: z.enum(["sandbox", "live"]),
  returnUrl: z.string().url(),
});

export const startSeoReportCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => startInput.parse(d))
  .handler(async ({ data, context }): Promise<{ clientSecret: string } | { error: string }> => {
    try {
      const priceCents = await readPriceCents();
      const stripe = createStripeClient(data.environment as StripeEnv);
      const { data: user } = await context.supabase.auth.getUser();
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        ui_mode: "embedded_page",
        return_url: data.returnUrl,
        ...(user.user?.email && { customer_email: user.user.email }),
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              product_data: { name: `SEO report · ${data.domain}` },
              unit_amount: priceCents,
            },
          },
        ],
        payment_intent_data: { description: `SEO report · ${data.domain}` },
        metadata: {
          kind: "seo_report",
          userId: context.userId,
          domain: data.domain,
          ...(data.listing_id ? { listing_id: data.listing_id } : {}),
        },
      });
      return { clientSecret: session.client_secret ?? "" };
    } catch (err) {
      return { error: getStripeErrorMessage(err) };
    }
  });

const activateInput = z.object({
  session_id: z.string().min(1).max(200),
  environment: z.enum(["sandbox", "live"]),
});

export const activateSeoReportFromSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => activateInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; already?: boolean; domain?: string; error?: string }> => {
    try {
      const stripe = createStripeClient(data.environment as StripeEnv);
      const session = await stripe.checkout.sessions.retrieve(data.session_id);
      if (session.payment_status !== "paid") return { ok: false, error: "Payment not complete" };
      const md = (session.metadata ?? {}) as Record<string, string>;
      if (md.kind !== "seo_report") return { ok: false, error: "Not an SEO report session" };
      if (md.userId !== context.userId) return { ok: false, error: "Session does not belong to you" };
      const domain = md.domain?.toLowerCase();
      if (!domain) return { ok: false, error: "Missing domain" };

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: existing } = await supabaseAdmin
        .from("seo_reports")
        .select("id")
        .eq("stripe_session_id", data.session_id)
        .maybeSingle();
      if (existing) return { ok: true, already: true, domain };

      const teaser = buildTeaser(domain);
      const full = buildFullReport(domain);

      const { error: insErr } = await supabaseAdmin.from("seo_reports").insert({
        buyer_id: context.userId,
        domain,
        listing_id: md.listing_id ?? null,
        stripe_session_id: data.session_id,
        price_cents: session.amount_total ?? 0,
        currency: (session.currency ?? "usd").toLowerCase(),
        teaser: teaser as unknown as never,
        full_report: full as unknown as never,
        source: "sample",
      });
      if (insErr) throw insErr;

      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "payment",
        action: "seo_report.purchased",
        actor_id: context.userId,
        target_type: "seo_report",
        target_id: domain,
        details: { domain, amount_cents: session.amount_total ?? 0 },
      });

      return { ok: true, domain };
    } catch (err) {
      return { ok: false, error: getStripeErrorMessage(err) };
    }
  });
