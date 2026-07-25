import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";

// ---------- Ingest (public, allow-list gated by RLS) ----------

const ALLOWED_EVENTS = [
  "page_view", "session_start", "scroll_depth", "dwell_seconds",
  "cta_click", "domain_view", "domain_click", "domain_quickview",
  "search_query", "filter_change", "favorite_toggle",
  "signup", "signin", "signout", "checkout_start", "purchase",
  "banner_click", "banner_impression", "ticker_click",
  "not_found_view", "not_found_search",
] as const;


const EventSchema = z.object({
  event_name: z.enum(ALLOWED_EVENTS),
  source: z.string().max(64).optional().nullable(),
  path: z.string().max(256).optional().nullable(),
  session_id: z.string().max(64).optional().nullable(),
  properties: z.record(z.unknown()).optional().nullable(),
  ts: z.number().optional(),
});

const IngestSchema = z.object({
  events: z.array(EventSchema).min(1).max(50),
});

function isBotUA(ua: string | null | undefined): boolean {
  if (!ua) return true;
  return /bot|crawl|spider|slurp|facebookexternalhit|preview|lighthouse|headlesschrome|puppeteer|playwright/i.test(ua);
}

export const recordAnalyticsEvents = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => IngestSchema.parse(input))
  .handler(async ({ data }) => {
    const ua = getRequestHeader("user-agent") ?? "";
    const bot = isBotUA(ua);
    const { createClient } = await import("@supabase/supabase-js");
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const supabase = createClient(process.env.SUPABASE_URL!, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
          h.set("apikey", key);
          // Forward the caller's Supabase bearer if present, so user_id is
          // populated by RLS (via auth.uid()) for signed-in visitors.
          const forward = getRequestHeader("authorization");
          if (forward) h.set("Authorization", forward);
          return fetch(input, { ...init, headers: h });
        },
      },
    });
    const rows = data.events.map((e) => ({
      event_name: e.event_name,
      source: e.source ?? null,
      path: e.path ?? null,
      session_id: e.session_id ?? null,
      properties: (e.properties ?? {}) as Record<string, unknown>,
      bot,
    }));
    const { error } = await supabase.from("analytics_events").insert(rows);
    if (error) throw new Error(error.message);
    return { accepted: rows.length, bot };
  });

// ---------- Admin read queries ----------

const RangeSchema = z.object({
  from: z.string(),
  to: z.string(),
  limit: z.number().int().min(1).max(200).optional(),
});

function useAdminClient() {
  return import("@/integrations/supabase/client.server").then((m) => m.supabaseAdmin);
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const admin = await useAdminClient();
  const { data, error } = await admin.rpc(name as never, args as never);
  if (error) throw new Error(error.message);
  return (data ?? []) as T;
}

export type EventSummaryRow = { event_name: string; total: number; unique_sessions: number; unique_users: number };
export const getInsightsSummary = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<EventSummaryRow[]>("insights_events_summary", { p_from: data.from, p_to: data.to })
  );

export type HourlyRow = { bucket: string; events: number; sessions: number; users: number };
export const getInsightsHourly = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<HourlyRow[]>("insights_events_hourly", { p_from: data.from, p_to: data.to })
  );

export type TopPathRow = { path: string; views: number; sessions: number };
export const getTopPaths = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<TopPathRow[]>("insights_top_paths", { p_from: data.from, p_to: data.to, p_limit: data.limit ?? 25 })
  );

export type TopCtaRow = { label: string; clicks: number; sessions: number };
export const getTopCtas = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<TopCtaRow[]>("insights_top_ctas", { p_from: data.from, p_to: data.to, p_limit: data.limit ?? 25 })
  );

export type SearchTermRow = { q: string; searches: number; zero_results: number };
export const getSearchTerms = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<SearchTermRow[]>("insights_search_terms", { p_from: data.from, p_to: data.to, p_limit: data.limit ?? 25 })
  );

export type TopDomainRow = { domain: string; views: number; clicks: number; favorites: number };
export const getTopDomains = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<TopDomainRow[]>("insights_top_domains", { p_from: data.from, p_to: data.to, p_limit: data.limit ?? 25 })
  );

// ---------- Per-domain drill-down ----------
export type DomainInsightDetail = {
  domain: string;
  totals: { views: number; clicks: number; quickviews: number; favorites: number; sessions: number };
  byDay: { day: string; views: number; clicks: number; favorites: number }[];
  byEvent: { event_name: string; total: number }[];
  byPath: { path: string; hits: number }[];
  byReferrer: { referrer: string; visits: number }[];
  byDevice: { device: string; sessions: number }[];
};

const DomainDetailInput = z.object({
  domain: z.string().min(1).max(255),
  from: z.string(),
  to: z.string(),
});

export const getDomainInsightDetail = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { domain: string; from: string; to: string }) => DomainDetailInput.parse(i))
  .handler(async ({ data }): Promise<DomainInsightDetail> => {
    const admin = await useAdminClient();
    const { data: row, error } = await admin.rpc("insights_domain_detail" as never, {
      p_domain: data.domain,
      p_from: data.from,
      p_to: data.to,
    } as never);
    if (error) throw new Error(error.message);
    return (row ?? {
      domain: data.domain, totals: { views: 0, clicks: 0, quickviews: 0, favorites: 0, sessions: 0 },
      byDay: [], byEvent: [], byPath: [], byReferrer: [], byDevice: [],
    }) as DomainInsightDetail;
  });

export type FunnelRow = { step: string; count: number };
export const getFunnel = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<FunnelRow[]>("insights_funnel", { p_from: data.from, p_to: data.to })
  );

export type DeviceRow = { device: string; sessions: number; events: number };
export const getDeviceBreakdown = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<DeviceRow[]>("insights_devices", { p_from: data.from, p_to: data.to })
  );

export type ReferrerRow = { referrer: string; sessions: number; visits: number };
export const getReferrers = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(({ data }) =>
    rpc<ReferrerRow[]>("insights_referrers", { p_from: data.from, p_to: data.to, p_limit: data.limit ?? 25 })
  );

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type RecentEventRow = {
  id: string;
  created_at: string;
  event_name: string;
  path: string | null;
  source: string | null;
  session_id: string | null;
  user_id: string | null;
  properties: Json;
};
export const getRecentEvents = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { limit?: number } | undefined) => ({ limit: i?.limit ?? 200 }))
  .handler(({ data }) =>
    rpc<RecentEventRow[]>("insights_recent_events", { p_limit: data.limit ?? 200 })
  );

// ---------- Aggregated counts from other tables (headline KPIs) ----------

export type InsightsKpis = {
  page_views: number;
  sessions: number;
  users_active: number;
  drop_clicks: number;
  banner_clicks: number;
  banner_impressions: number;
  ticker_clicks: number;
  favorites: number;
  bids: number;
  orders_paid: number;
  orders_revenue: number;
  signups: number;
  blog_views: number;
};
export const getInsightsKpis = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string }) => RangeSchema.parse(i))
  .handler(async ({ data }) => {
    const admin = await useAdminClient();

    const headCount = async (
      table: string,
      col: string,
      eq?: [string, string],
    ): Promise<number> => {
      let q = admin.from(table as never).select("*", { count: "exact", head: true })
        .gte(col, data.from).lte(col, data.to);
      if (eq) q = (q as unknown as { eq: (a: string, b: string) => typeof q }).eq(eq[0], eq[1]);
      const { count, error } = await q;
      if (error) throw new Error(error.message);
      return count ?? 0;
    };

    const summary = await rpc<EventSummaryRow[]>("insights_events_summary", { p_from: data.from, p_to: data.to });
    const pv = summary.find((r) => r.event_name === "page_view");

    const [
      drop_clicks,
      banner_clicks,
      banner_impressions,
      ticker_clicks,
      favorites,
      bids,
      orders_paid,
      signups,
      paidOrdersRes,
      blogViewsRes,
    ] = await Promise.all([
      headCount("drop_clicks", "created_at"),
      headCount("analytics_events", "created_at", ["event_name", "banner_click"]),
      headCount("analytics_events", "created_at", ["event_name", "banner_impression"]),
      headCount("ticker_click_events", "created_at"),
      headCount("favorites", "created_at"),
      headCount("bids", "created_at"),
      headCount("orders", "created_at", ["status", "paid"]),
      headCount("profiles", "created_at"),
      admin.from("orders").select("amount").eq("status", "paid").gte("created_at", data.from).lte("created_at", data.to),
      admin.from("blog_post_metrics").select("views"),
    ]);

    const orders_revenue = ((paidOrdersRes.data ?? []) as { amount: number | null }[])
      .reduce((a, r) => a + (Number(r.amount) || 0), 0);
    const blog_views = ((blogViewsRes.data ?? []) as { views: number | null }[])
      .reduce((a, r) => a + (r.views ?? 0), 0);

    return {
      page_views: pv?.total ?? 0,
      sessions: pv?.unique_sessions ?? 0,
      users_active: pv?.unique_users ?? 0,
      drop_clicks,
      banner_clicks,
      banner_impressions,
      ticker_clicks,
      favorites,
      bids,
      orders_paid,
      orders_revenue,
      signups,
      blog_views,
    } satisfies InsightsKpis;
  });

// ---------- 404 tracking ----------

export type NotFoundPathRow = { path: string; hits: number; sessions: number; last_seen: string };
export type NotFoundSearchRow = { q: string; searches: number };
export type NotFoundRecentRow = {
  id: string;
  created_at: string;
  path: string | null;
  referrer: string | null;
  query: string | null;
  session_id: string | null;
};
export type NotFoundReport = {
  total: number;
  unique_paths: number;
  unique_sessions: number;
  top_paths: NotFoundPathRow[];
  top_referrers: { referrer: string; hits: number }[];
  top_searches: NotFoundSearchRow[];
  recent: NotFoundRecentRow[];
};

export const getNotFoundReport = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i: { from: string; to: string; limit?: number }) => RangeSchema.parse(i))
  .handler(async ({ data }): Promise<NotFoundReport> => {
    const admin = await useAdminClient();
    const limit = data.limit ?? 25;

    const { data: viewRows, error: viewErr } = await admin
      .from("analytics_events")
      .select("id, created_at, path, session_id, properties")
      .eq("event_name", "not_found_view")
      .eq("bot", false)
      .gte("created_at", data.from)
      .lte("created_at", data.to)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (viewErr) throw new Error(viewErr.message);

    const { data: searchRows, error: searchErr } = await admin
      .from("analytics_events")
      .select("id, created_at, path, session_id, properties")
      .eq("event_name", "not_found_search")
      .eq("bot", false)
      .gte("created_at", data.from)
      .lte("created_at", data.to)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (searchErr) throw new Error(searchErr.message);

    type Row = { id: string; created_at: string; path: string | null; session_id: string | null; properties: Record<string, unknown> | null };
    const views = (viewRows ?? []) as Row[];
    const searches = (searchRows ?? []) as Row[];

    const pathAgg = new Map<string, { hits: number; sessions: Set<string>; last: string }>();
    const refAgg = new Map<string, number>();
    for (const r of views) {
      const p = r.path ?? "(unknown)";
      const cur = pathAgg.get(p) ?? { hits: 0, sessions: new Set<string>(), last: r.created_at };
      cur.hits += 1;
      if (r.session_id) cur.sessions.add(r.session_id);
      if (r.created_at > cur.last) cur.last = r.created_at;
      pathAgg.set(p, cur);
      const ref = (r.properties?.["referrer"] as string | null | undefined) || "(direct)";
      refAgg.set(ref, (refAgg.get(ref) ?? 0) + 1);
    }

    const searchAgg = new Map<string, number>();
    for (const r of searches) {
      const q = String((r.properties?.["q"] as string | undefined) ?? "").trim().toLowerCase();
      if (!q) continue;
      searchAgg.set(q, (searchAgg.get(q) ?? 0) + 1);
    }

    const top_paths: NotFoundPathRow[] = [...pathAgg.entries()]
      .map(([path, v]) => ({ path, hits: v.hits, sessions: v.sessions.size, last_seen: v.last }))
      .sort((a, b) => b.hits - a.hits).slice(0, limit);
    const top_referrers = [...refAgg.entries()]
      .map(([referrer, hits]) => ({ referrer, hits }))
      .sort((a, b) => b.hits - a.hits).slice(0, limit);
    const top_searches: NotFoundSearchRow[] = [...searchAgg.entries()]
      .map(([q, searches]) => ({ q, searches }))
      .sort((a, b) => b.searches - a.searches).slice(0, limit);

    const recent: NotFoundRecentRow[] = views.slice(0, 50).map((r) => ({
      id: r.id,
      created_at: r.created_at,
      path: r.path,
      referrer: (r.properties?.["referrer"] as string | null | undefined) ?? null,
      query: (r.properties?.["q"] as string | null | undefined) ?? null,
      session_id: r.session_id,
    }));

    const uniqSessions = new Set<string>();
    for (const r of views) if (r.session_id) uniqSessions.add(r.session_id);

    return {
      total: views.length,
      unique_paths: pathAgg.size,
      unique_sessions: uniqSessions.size,
      top_paths,
      top_referrers,
      top_searches,
      recent,
    };
  });
