// Public "trending domains" feed for the 404 page and other browse surfaces.
// Blends click velocity (last 24h vs prior 6 days) with recency of the drop
// to rank dropped domains, and attaches a short human-readable reason badge:
//   - "Hot today"  → clicks in the last 24h are the dominant signal
//   - "Rising"     → 24h rate meaningfully above the prior 6-day daily average
//   - "New drop"   → seen in the last 3 days (recency wins over sparse clicks)
//   - "Trending"   → generic fallback when a domain has clicks but no spike
// Read-only, safe for anon: only exposes public columns already rendered on
// /drops and /search.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  limit: z.number().int().min(1).max(12).default(6),
});

export type TrendingReason = "hot_today" | "rising" | "new_drop" | "trending";

export type TrendingDrop = {
  id: string;
  domain: string;
  clicks: number;
  clicks_24h: number;
  score: number;
  reason: TrendingReason;
  reason_label: string;
  valuation_marketplace: number | null;
  premium_price_usd: number | null;
  is_available: boolean | null;
};

export type TrendingListing = {
  slug: string;
  domain: string;
  listing_type: string | null;
  buy_price: number | null;
  monthly_price: number | null;
  currency: string | null;
  featured: boolean | null;
};

export type TrendingDomainsResult = {
  drops: TrendingDrop[];
  listings: TrendingListing[];
};

async function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(process.env.SUPABASE_URL!, key, {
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
}

const REASON_LABELS: Record<TrendingReason, string> = {
  hot_today: "Hot today",
  rising: "Rising",
  new_drop: "New drop",
  trending: "Trending",
};

function pickReason(args: {
  clicks24h: number;
  clicks7d: number;
  seenAt: string | null;
  now: number;
}): TrendingReason {
  const { clicks24h, clicks7d, seenAt, now } = args;
  const seenMs = seenAt ? Date.parse(seenAt) : NaN;
  const ageDays = Number.isFinite(seenMs) ? (now - seenMs) / 86_400_000 : Infinity;
  const prior = Math.max(0, clicks7d - clicks24h);
  const priorDailyAvg = prior / 6;

  // Strong same-day spike dominates.
  if (clicks24h >= 5 || (clicks24h >= 3 && clicks24h >= clicks7d * 0.5)) {
    return "hot_today";
  }
  // Meaningful acceleration vs the previous 6-day baseline.
  if (clicks24h >= 2 && clicks24h > priorDailyAvg * 2) {
    return "rising";
  }
  // Freshly imported drops with little history yet.
  if (ageDays <= 3) {
    return "new_drop";
  }
  return "trending";
}

export const listTrendingDomains = createServerFn({ method: "GET" })
  .inputValidator((i: unknown) => Input.parse(i ?? {}))
  .handler(async ({ data }): Promise<TrendingDomainsResult> => {
    const supabase = await publicClient();
    const now = Date.now();
    const sevenDaysAgo = new Date(now - 7 * 86_400_000).toISOString();
    const oneDayAgoMs = now - 86_400_000;

    // 1) Pull click events for the last 7 days with timestamps so we can
    //    split 24h vs prior 6-day counts.
    const clicksRes = await supabase
      .from("drop_clicks")
      .select("dropped_domain_id, created_at")
      .gte("created_at", sevenDaysAgo)
      .not("dropped_domain_id", "is", null)
      .limit(4000);

    const clicks7d = new Map<string, number>();
    const clicks24h = new Map<string, number>();
    for (const row of (clicksRes.data ?? []) as { dropped_domain_id: string | null; created_at: string }[]) {
      const id = row.dropped_domain_id;
      if (!id) continue;
      clicks7d.set(id, (clicks7d.get(id) ?? 0) + 1);
      if (Date.parse(row.created_at) >= oneDayAgoMs) {
        clicks24h.set(id, (clicks24h.get(id) ?? 0) + 1);
      }
    }

    // Candidate pool: any id with clicks in the last 7 days.
    const candidateIds = [...clicks7d.keys()];
    const overFetch = Math.min(candidateIds.length, Math.max(data.limit * 3, 12));
    const initialTop = candidateIds
      .sort((a, b) => (clicks24h.get(b) ?? 0) * 3 + (clicks7d.get(b) ?? 0)
        - ((clicks24h.get(a) ?? 0) * 3 + (clicks7d.get(a) ?? 0)))
      .slice(0, overFetch);

    let drops: TrendingDrop[] = [];
    if (initialTop.length > 0) {
      const dropsRes = await supabase
        .from("dropped_domains")
        .select("id, domain, valuation_marketplace, premium_price_usd, is_available, seen_at")
        .in("id", initialTop);
      const rows = (dropsRes.data ?? []) as Array<{
        id: string;
        domain: string;
        valuation_marketplace: number | null;
        premium_price_usd: number | null;
        is_available: boolean | null;
        seen_at: string | null;
      }>;

      drops = rows.map((d) => {
        const c24 = clicks24h.get(d.id) ?? 0;
        const c7 = clicks7d.get(d.id) ?? 0;
        const seenMs = d.seen_at ? Date.parse(d.seen_at) : NaN;
        const ageDays = Number.isFinite(seenMs) ? (now - seenMs) / 86_400_000 : 30;
        // Recency boost decays over ~14 days.
        const recency = Math.max(0, 1 - ageDays / 14);
        // Blended score: 24h clicks weigh 3x, 7d clicks 1x, plus small recency lift.
        const score = c24 * 3 + c7 + recency * 2;
        const reason = pickReason({ clicks24h: c24, clicks7d: c7, seenAt: d.seen_at, now });
        return {
          id: d.id,
          domain: d.domain,
          clicks: c7,
          clicks_24h: c24,
          score,
          reason,
          reason_label: REASON_LABELS[reason],
          valuation_marketplace: d.valuation_marketplace ?? null,
          premium_price_usd: d.premium_price_usd ?? null,
          is_available: d.is_available ?? null,
        } satisfies TrendingDrop;
      });

      drops.sort((a, b) => b.score - a.score);
      drops = drops.slice(0, data.limit);
    }

    // Fallback: quiet week — surface newest drops flagged "New drop" so the
    // section is never empty.
    if (drops.length < data.limit) {
      const need = data.limit - drops.length;
      const skipIds = new Set(drops.map((d) => d.id));
      const fillRes = await supabase
        .from("dropped_domains")
        .select("id, domain, valuation_marketplace, premium_price_usd, is_available, seen_at")
        .order("seen_at", { ascending: false })
        .limit(need + drops.length);
      for (const r of (fillRes.data ?? []) as Array<{
        id: string;
        domain: string;
        valuation_marketplace: number | null;
        premium_price_usd: number | null;
        is_available: boolean | null;
        seen_at: string | null;
      }>) {
        if (skipIds.has(r.id)) continue;
        const reason = pickReason({ clicks24h: 0, clicks7d: 0, seenAt: r.seen_at, now });
        drops.push({
          id: r.id,
          domain: r.domain,
          clicks: 0,
          clicks_24h: 0,
          score: 0,
          reason,
          reason_label: REASON_LABELS[reason],
          valuation_marketplace: r.valuation_marketplace ?? null,
          premium_price_usd: r.premium_price_usd ?? null,
          is_available: r.is_available ?? null,
        });
        if (drops.length >= data.limit) break;
      }
    }

    // 2) Trending listings — featured first, then newest active.
    const listingsRes = await supabase
      .from("listings")
      .select("slug, domain, listing_type, buy_price, monthly_price, currency, featured, created_at")
      .eq("status", "active")
      .order("featured", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(data.limit);

    const listings: TrendingListing[] = ((listingsRes.data ?? []) as Array<{
      slug: string;
      domain: string;
      listing_type: string | null;
      buy_price: number | null;
      monthly_price: number | null;
      currency: string | null;
      featured: boolean | null;
    }>).map((l) => ({
      slug: l.slug,
      domain: l.domain,
      listing_type: l.listing_type ?? null,
      buy_price: l.buy_price ?? null,
      monthly_price: l.monthly_price ?? null,
      currency: l.currency ?? null,
      featured: l.featured ?? null,
    }));

    return { drops, listings };
  });
