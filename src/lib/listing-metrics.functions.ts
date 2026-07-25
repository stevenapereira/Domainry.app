import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

const trackInput = z.object({
  listingId: z.string().uuid(),
  kind: z.enum(["impression", "click"]),
  listingType: z.string().max(32).optional(),
  device: z.enum(["mobile", "tablet", "desktop", "unknown"]).optional(),
});

/**
 * Public counter bump for listing impressions/clicks.
 * Client-side dedupes within a session to avoid inflating.
 */
export const trackListingMetric = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => trackInput.parse(data))
  .handler(async ({ data }) => {
    const sb = publicClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (sb as any).rpc("bump_listing_metric", {
      p_listing_id: data.listingId,
      p_kind: data.kind,
      p_listing_type: data.listingType ?? "unknown",
      p_device: data.device ?? "unknown",
    });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  });

/** Owner reads its own listing metrics for a set of ids. */
export const getMyListingMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ listingIds: z.array(z.string().uuid()).max(500) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    if (data.listingIds.length === 0) return { metrics: {} as Record<string, { impressions: number; clicks: number }> };
    const { data: rows, error } = await context.supabase
      .from("listing_metrics")
      .select("listing_id, impressions, clicks")
      .in("listing_id", data.listingIds);
    if (error) throw new Error(error.message);
    const metrics: Record<string, { impressions: number; clicks: number }> = {};
    for (const r of rows ?? []) {
      metrics[r.listing_id as string] = {
        impressions: Number(r.impressions ?? 0),
        clicks: Number(r.clicks ?? 0),
      };
    }
    return { metrics };
  });

/** Owner reads its own listing metrics over a date range (last N days). */
export const getMyListingMetricsRange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({
      listingIds: z.array(z.string().uuid()).max(500),
      days: z.number().int().min(1).max(365).default(30),
    }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const empty = { metrics: {} as Record<string, { impressions: number; clicks: number }>, days: data.days };
    if (data.listingIds.length === 0) return empty;
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - (data.days - 1));
    since.setUTCHours(0, 0, 0, 0);
    const sinceDay = since.toISOString().slice(0, 10);
    const { data: rows, error } = await context.supabase
      .from("listing_metric_events")
      .select("listing_id, impressions, clicks")
      .in("listing_id", data.listingIds)
      .gte("day", sinceDay);
    if (error) throw new Error(error.message);
    const metrics: Record<string, { impressions: number; clicks: number }> = {};
    for (const r of rows ?? []) {
      const key = r.listing_id as string;
      const cur = metrics[key] ?? { impressions: 0, clicks: 0 };
      cur.impressions += Number(r.impressions ?? 0);
      cur.clicks += Number(r.clicks ?? 0);
      metrics[key] = cur;
    }
    return { metrics, days: data.days };
  });

export type MetricPoint = { day: string; impressions: number; clicks: number };
export type MetricBreakdown = { key: string; impressions: number; clicks: number };

/**
 * Owner-only per-domain analytics. Returns daily timeseries and breakdowns
 * by listing type (Buy / Rent / Bid) and device.
 */
export const getListingAnalytics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({
      listingId: z.string().uuid(),
      days: z.number().int().min(1).max(365).default(30),
    }).parse(data),
  )
  .handler(async ({ data, context }) => {
    // Ownership check — RLS on listing_metric_events already enforces this,
    // but we also want a helpful error and the listing metadata.
    const { data: listing, error: lerr } = await context.supabase
      .from("listings")
      .select("id, domain, listing_type, seller_id")
      .eq("id", data.listingId)
      .maybeSingle();
    if (lerr) throw new Error(lerr.message);
    if (!listing || listing.seller_id !== context.userId) {
      throw new Error("Not found");
    }

    const since = new Date();
    since.setUTCDate(since.getUTCDate() - (data.days - 1));
    since.setUTCHours(0, 0, 0, 0);
    const sinceDay = since.toISOString().slice(0, 10);

    const { data: rows, error } = await context.supabase
      .from("listing_metric_events")
      .select("day, listing_type, device, impressions, clicks")
      .eq("listing_id", data.listingId)
      .gte("day", sinceDay);
    if (error) throw new Error(error.message);

    // Timeseries (fill zero days)
    const seriesMap = new Map<string, { impressions: number; clicks: number }>();
    for (let i = 0; i < data.days; i++) {
      const d = new Date(since);
      d.setUTCDate(since.getUTCDate() + i);
      seriesMap.set(d.toISOString().slice(0, 10), { impressions: 0, clicks: 0 });
    }
    const byType = new Map<string, { impressions: number; clicks: number }>();
    const byDevice = new Map<string, { impressions: number; clicks: number }>();
    let totalImpressions = 0;
    let totalClicks = 0;

    for (const r of rows ?? []) {
      const day = String(r.day);
      const imp = Number(r.impressions ?? 0);
      const clk = Number(r.clicks ?? 0);
      totalImpressions += imp;
      totalClicks += clk;
      const s = seriesMap.get(day);
      if (s) {
        s.impressions += imp;
        s.clicks += clk;
      }
      const tk = String(r.listing_type ?? "unknown");
      const tb = byType.get(tk) ?? { impressions: 0, clicks: 0 };
      tb.impressions += imp;
      tb.clicks += clk;
      byType.set(tk, tb);
      const dk = String(r.device ?? "unknown");
      const db = byDevice.get(dk) ?? { impressions: 0, clicks: 0 };
      db.impressions += imp;
      db.clicks += clk;
      byDevice.set(dk, db);
    }

    const series: MetricPoint[] = Array.from(seriesMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, v]) => ({ day, ...v }));
    const toBreakdown = (m: Map<string, { impressions: number; clicks: number }>): MetricBreakdown[] =>
      Array.from(m.entries())
        .map(([key, v]) => ({ key, ...v }))
        .sort((a, b) => b.impressions - a.impressions);

    return {
      listing: { id: listing.id, domain: listing.domain, listing_type: listing.listing_type },
      totals: { impressions: totalImpressions, clicks: totalClicks },
      series,
      byType: toBreakdown(byType),
      byDevice: toBreakdown(byDevice),
      days: data.days,
    };
  });
