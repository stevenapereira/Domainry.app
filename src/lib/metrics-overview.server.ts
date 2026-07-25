export type MetricsRangeInput = {
  from?: string;
  to?: string;
};

export type EventDetailsInput = {
  event: string;
  from?: string;
  to?: string;
  limit?: number;
};

export type MetricsOverviewResult = {
  generated_at: string;
  cached?: boolean;
  cache_status?: "ready" | "warming" | "fallback" | "error";
  cache_refreshed_at?: string | null;
  cache_error?: string | null;
  range: { from: string; to: string; duration_ms: number };
  analytics: {
    total: number;
    period: number;
    top_events: Array<{ name: string; count: number }>;
    top_paths: Array<{ path: string; count: number }>;
  };
  visitors: { unique_sessions_period: number };
  drops: {
    total_domains: number;
    clicks_total: number;
    clicks_period: number;
    public_refresh_total: number;
    public_refresh_period: number;
  };
  listings: { total: number; active: number; impressions_total: number; clicks_total: number };
  banner: { impressions_total: number; clicks_total: number };
  engagement: { favorites_total: number; drop_favorites_total: number; auctions_total: number };
  users: { profiles_total: number };
  ops: { audit_total: number; audit_period: number; loader_failures_period: number };
};

export type MetricsTimeseriesResult = {
  range: { from: string; to: string; bucket_ms: number };
  points: Array<{
    bucket: string;
    events: number;
    drop_clicks: number;
    public_refresh: number;
    unique_sessions: number;
  }>;
};

export type EventDetailsResult = {
  event: string;
  range: { from: string; to: string };
  total_in_range: number;
  returned: number;
  unique_sessions_sample: number;
  top_paths: Array<{ path: string; count: number }>;
  timeline: Array<{ bucket: string; count: number }>;
  rows: Array<{
    id: string;
    created_at: string;
    path: string | null;
    session_id: string | null;
    source: string | null;
    properties_json: string | null;
  }>;
};

const OVERVIEW_TIMEOUT_MS = 6_500;
const SNAPSHOT_MAX_AGE_MS = 10 * 60_000;
const SNAPSHOT_TABLE = "metrics_overview_snapshots";

class MetricsOverviewTimeoutError extends Error {
  constructor() {
    super("Metrics overview timed out before the backend responded.");
    this.name = "MetricsOverviewTimeoutError";
  }
}

function nowWindow(input: MetricsRangeInput | undefined) {
  const now = Date.now();
  const toMs = input?.to ? new Date(input.to).getTime() : now;
  const fromMs = input?.from ? new Date(input.from).getTime() : toMs - 24 * 60 * 60 * 1000;
  const safeTo = Number.isFinite(toMs) ? toMs : now;
  const safeFrom = Number.isFinite(fromMs) ? fromMs : safeTo - 24 * 60 * 60 * 1000;
  return {
    fromMs: Math.min(safeFrom, safeTo),
    toMs: Math.max(safeFrom, safeTo),
    fromISO: new Date(Math.min(safeFrom, safeTo)).toISOString(),
    toISO: new Date(Math.max(safeFrom, safeTo)).toISOString(),
  };
}

function rangeKeyFor(fromMs: number, toMs: number): "24h" | "7d" | "30d" | null {
  const duration = Math.max(1, toMs - fromMs);
  const hour = 60 * 60 * 1000;
  const close = (target: number) => Math.abs(duration - target) < 10 * 60 * 1000;
  if (close(24 * hour)) return "24h";
  if (close(7 * 24 * hour)) return "7d";
  if (close(30 * 24 * hour)) return "30d";
  return null;
}

function windowForRangeKey(rangeKey: "24h" | "7d" | "30d") {
  const toMs = Date.now();
  const durations = {
    "24h": 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
  } as const;
  const fromMs = toMs - durations[rangeKey];
  return { fromMs, toMs, fromISO: new Date(fromMs).toISOString(), toISO: new Date(toMs).toISOString() };
}

function withTimeout<T>(promise: Promise<T>, ms = OVERVIEW_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new MetricsOverviewTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function adminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as {
    from: (table: string) => any;
    rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
}

async function countRows(
  table: string,
  filter?: (q: any) => any,
  mode: "exact" | "estimated" = filter ? "exact" : "estimated",
): Promise<number> {
  try {
    const admin = await adminClient();
    let q = admin.from(table).select("*", { count: mode, head: true });
    if (filter) q = filter(q);
    const { count, error } = await withTimeout(Promise.resolve(q), filter ? 4_500 : 3_000);
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

async function selectRows<T>(query: any, fallback: T, timeout = 5_000): Promise<T> {
  try {
    const { data, error } = await withTimeout(Promise.resolve(query), timeout);
    if (error) return fallback;
    return (data ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function emptyOverview(fromMs: number, toMs: number, status: MetricsOverviewResult["cache_status"] = "warming"): MetricsOverviewResult {
  return {
    generated_at: new Date().toISOString(),
    cached: true,
    cache_status: status,
    cache_refreshed_at: null,
    cache_error: status === "warming" ? "Metrics are warming up; the background refresh will fill this shortly." : null,
    range: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), duration_ms: Math.max(1, toMs - fromMs) },
    analytics: { total: 0, period: 0, top_events: [], top_paths: [] },
    visitors: { unique_sessions_period: 0 },
    drops: { total_domains: 0, clicks_total: 0, clicks_period: 0, public_refresh_total: 0, public_refresh_period: 0 },
    listings: { total: 0, active: 0, impressions_total: 0, clicks_total: 0 },
    banner: { impressions_total: 0, clicks_total: 0 },
    engagement: { favorites_total: 0, drop_favorites_total: 0, auctions_total: 0 },
    users: { profiles_total: 0 },
    ops: { audit_total: 0, audit_period: 0, loader_failures_period: 0 },
  };
}

function asOverview(value: unknown): MetricsOverviewResult | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<MetricsOverviewResult>;
  if (!candidate.range || !candidate.analytics || !candidate.drops) return null;
  return candidate as MetricsOverviewResult;
}

async function readSnapshot(rangeKey: string, allowStale = true): Promise<MetricsOverviewResult | null> {
  try {
    const admin = await adminClient();
    const row = await selectRows<any>(
      admin
        .from(SNAPSHOT_TABLE)
        .select("range_key, snapshot, status, error_message, refreshed_at, updated_at")
        .eq("range_key", rangeKey)
        .maybeSingle(),
      null,
      2_500,
    );
    const overview = asOverview(row?.snapshot);
    if (!overview) return null;
    const refreshed = row.refreshed_at ? Date.parse(row.refreshed_at) : 0;
    if (!allowStale && (!refreshed || Date.now() - refreshed > SNAPSHOT_MAX_AGE_MS)) return null;
    return {
      ...overview,
      cached: true,
      cache_status: row.status === "ready" ? "ready" : "fallback",
      cache_refreshed_at: row.refreshed_at ?? null,
      cache_error: row.error_message ?? null,
    };
  } catch {
    return null;
  }
}

async function writeSnapshot(rangeKey: string, result: MetricsOverviewResult, status: "ready" | "error" = "ready", error?: string) {
  try {
    const admin = await adminClient();
    await withTimeout(
      Promise.resolve(
        admin.from(SNAPSHOT_TABLE).upsert(
          {
            range_key: rangeKey,
            range_from: result.range.from,
            range_to: result.range.to,
            snapshot: result,
            status,
            error_message: error ?? null,
            refreshed_at: new Date().toISOString(),
            duration_ms: 0,
          },
          { onConflict: "range_key" },
        ),
      ),
      2_500,
    );
  } catch {
    // The snapshot table may not exist in older preview databases. The UI still
    // receives the in-request result; background persistence is best-effort.
  }
}

async function computeMetricsOverview(fromMs: number, toMs: number): Promise<MetricsOverviewResult> {
  const fromISO = new Date(fromMs).toISOString();
  const toISO = new Date(toMs).toISOString();
  const admin = await adminClient();
  const inRange = (col: string) => (q: any) => q.gte(col, fromISO).lte(col, toISO);

  const recentEventsPromise = selectRows<Array<{ event_name: string; session_id: string | null; path: string | null; created_at: string }>>(
    admin
      .from("analytics_events")
      .select("event_name, session_id, path, created_at")
      .eq("bot", false)
      .gte("created_at", fromISO)
      .lte("created_at", toISO)
      .order("created_at", { ascending: false })
      .limit(5000),
    [],
    5_500,
  );

  const [
    recentEvents,
    analyticsTotal,
    dropClicksTotal,
    dropClicksPeriod,
    publicRefreshTotal,
    publicRefreshPeriod,
    favoritesTotal,
    dropFavoritesTotal,
    profilesTotal,
    listingsTotal,
    listingsActive,
    dropsTotal,
    auctionsTotal,
    auditTotal,
    auditPeriod,
    loaderFailuresPeriod,
    lmRows,
    bannerRows,
    bannerHistRows,
  ] = await Promise.all([
    recentEventsPromise,
    countRows("analytics_events"),
    countRows("drop_clicks"),
    countRows("drop_clicks", inRange("created_at")),
    countRows("public_drops_refresh_logs"),
    countRows("public_drops_refresh_logs", inRange("triggered_at")),
    countRows("favorites"),
    countRows("drop_favorites"),
    countRows("profiles"),
    countRows("listings"),
    countRows("listings", (q) => q.eq("status", "active")),
    countRows("dropped_domains"),
    countRows("auctions"),
    countRows("audit_logs"),
    countRows("audit_logs", inRange("created_at")),
    countRows("loader_failure_logs", inRange("created_at")),
    selectRows<Array<{ impressions: number | null; clicks: number | null }>>(admin.from("listing_metrics").select("impressions, clicks"), [], 4_000),
    selectRows<Array<{ impressions: number | null; clicks: number | null }>>(admin.from("homepage_banner_slots").select("impressions, clicks"), [], 4_000),
    selectRows<Array<{ impressions: number | null; clicks: number | null }>>(admin.from("homepage_banner_slots_history").select("impressions, clicks"), [], 4_000),
  ]);

  const eventCounts = new Map<string, number>();
  const uniqSessions = new Set<string>();
  const pathCounts = new Map<string, number>();
  for (const r of recentEvents) {
    eventCounts.set(r.event_name, (eventCounts.get(r.event_name) ?? 0) + 1);
    if (r.session_id) uniqSessions.add(r.session_id);
    if (r.path) pathCounts.set(r.path, (pathCounts.get(r.path) ?? 0) + 1);
  }

  const topEvents = Array.from(eventCounts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 12);
  const topPaths = Array.from(pathCounts.entries()).map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count).slice(0, 12);
  const listingImpressions = lmRows.reduce((s, r) => s + (r.impressions ?? 0), 0);
  const listingClicks = lmRows.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const bannerImpressions = [...bannerRows, ...bannerHistRows].reduce((s, r) => s + (r.impressions ?? 0), 0);
  const bannerClicks = [...bannerRows, ...bannerHistRows].reduce((s, r) => s + (r.clicks ?? 0), 0);

  return {
    generated_at: new Date().toISOString(),
    cached: false,
    cache_status: "ready",
    range: { from: fromISO, to: toISO, duration_ms: Math.max(1, toMs - fromMs) },
    analytics: { total: analyticsTotal, period: recentEvents.length, top_events: topEvents, top_paths: topPaths },
    visitors: { unique_sessions_period: uniqSessions.size },
    drops: { total_domains: dropsTotal, clicks_total: dropClicksTotal, clicks_period: dropClicksPeriod, public_refresh_total: publicRefreshTotal, public_refresh_period: publicRefreshPeriod },
    listings: { total: listingsTotal, active: listingsActive, impressions_total: listingImpressions, clicks_total: listingClicks },
    banner: { impressions_total: bannerImpressions, clicks_total: bannerClicks },
    engagement: { favorites_total: favoritesTotal, drop_favorites_total: dropFavoritesTotal, auctions_total: auctionsTotal },
    users: { profiles_total: profilesTotal },
    ops: { audit_total: auditTotal, audit_period: auditPeriod, loader_failures_period: loaderFailuresPeriod },
  };
}

function toSafeMetricsError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "Unable to load metrics overview.");
  return message.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
}

export async function getMetricsOverviewCached(input: MetricsRangeInput | undefined): Promise<MetricsOverviewResult> {
  const w = nowWindow(input);
  const rangeKey = rangeKeyFor(w.fromMs, w.toMs);

  // Always return any existing snapshot immediately so the UI never hangs.
  // The "Refresh snapshot" button overwrites the snapshot with fresh data.
  if (rangeKey) {
    const existing = await readSnapshot(rangeKey, true);
    if (existing) {
      const refreshedAt = existing.cache_refreshed_at ? Date.parse(existing.cache_refreshed_at) : 0;
      const ageMs = Date.now() - refreshedAt;
      if (existing.cache_status === "ready" && ageMs <= SNAPSHOT_MAX_AGE_MS) return existing;
      return {
        ...existing,
        cache_status: "fallback",
        cache_error: existing.cache_error || "Snapshot is older than 10 minutes. Click refresh to update.",
      };
    }
  }

  try {
    const result = await withTimeout(computeMetricsOverview(w.fromMs, w.toMs), OVERVIEW_TIMEOUT_MS);
    if (rangeKey) await writeSnapshot(rangeKey, result);
    return result;
  } catch (error) {
    return emptyOverview(w.fromMs, w.toMs, "warming");
  }
}

export async function refreshMetricsOverviewSnapshot(rangeKey: "24h" | "7d" | "30d" = "24h") {
  const w = windowForRangeKey(rangeKey);
  try {
    const result = await withTimeout(computeMetricsOverview(w.fromMs, w.toMs), 20_000);
    await writeSnapshot(rangeKey, { ...result, cached: true, cache_status: "ready" });
    return result;
  } catch (error) {
    const fallback = emptyOverview(w.fromMs, w.toMs, "error");
    await writeSnapshot(rangeKey, fallback, "error", toSafeMetricsError(error));
    throw error;
  }
}

export async function refreshMetricsOverviewSnapshots() {
  const results = await Promise.allSettled([
    refreshMetricsOverviewSnapshot("24h"),
    refreshMetricsOverviewSnapshot("7d"),
    refreshMetricsOverviewSnapshot("30d"),
  ]);
  return {
    ok: results.every((r) => r.status === "fulfilled"),
    refreshed: results.filter((r) => r.status === "fulfilled").length,
    failed: results.filter((r) => r.status === "rejected").length,
    at: new Date().toISOString(),
  };
}

export async function getMetricsTimeseriesData(input: MetricsRangeInput | undefined): Promise<MetricsTimeseriesResult> {
  const { fromMs, toMs, fromISO, toISO } = nowWindow(input);
  const rangeMs = Math.max(1, toMs - fromMs);
  const bucketMs = rangeMs <= 26 * 60 * 60 * 1000 ? 60 * 60 * 1000 : rangeMs <= 8 * 24 * 60 * 60 * 1000 ? 6 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const bucketCount = Math.max(1, Math.ceil(rangeMs / bucketMs));
  const bucketOf = (iso: string): number => Math.floor((new Date(iso).getTime() - fromMs) / bucketMs);
  const admin = await adminClient();
  const [ev, dc, pr] = await Promise.all([
    selectRows<Array<{ created_at: string; session_id: string | null }>>(admin.from("analytics_events").select("created_at, session_id").eq("bot", false).gte("created_at", fromISO).lte("created_at", toISO).limit(20000), [], 6_000),
    selectRows<Array<{ created_at: string }>>(admin.from("drop_clicks").select("created_at").gte("created_at", fromISO).lte("created_at", toISO).limit(20000), [], 6_000),
    selectRows<Array<{ triggered_at: string }>>(admin.from("public_drops_refresh_logs").select("triggered_at").gte("triggered_at", fromISO).lte("triggered_at", toISO).limit(20000), [], 6_000),
  ]);
  const events = new Array(bucketCount).fill(0) as number[];
  const clicks = new Array(bucketCount).fill(0) as number[];
  const refreshes = new Array(bucketCount).fill(0) as number[];
  const sessionSets: Array<Set<string>> = Array.from({ length: bucketCount }, () => new Set<string>());
  for (const r of ev) {
    const i = bucketOf(r.created_at);
    if (i >= 0 && i < bucketCount) {
      events[i] += 1;
      if (r.session_id) sessionSets[i].add(r.session_id);
    }
  }
  for (const r of dc) {
    const i = bucketOf(r.created_at);
    if (i >= 0 && i < bucketCount) clicks[i] += 1;
  }
  for (const r of pr) {
    const i = bucketOf(r.triggered_at);
    if (i >= 0 && i < bucketCount) refreshes[i] += 1;
  }
  return {
    range: { from: fromISO, to: toISO, bucket_ms: bucketMs },
    points: Array.from({ length: bucketCount }, (_, i) => ({
      bucket: new Date(fromMs + i * bucketMs).toISOString(),
      events: events[i],
      drop_clicks: clicks[i],
      public_refresh: refreshes[i],
      unique_sessions: sessionSets[i].size,
    })),
  };
}

export async function getEventDetailsData(input: EventDetailsInput): Promise<EventDetailsResult> {
  if (!input?.event || typeof input.event !== "string") throw new Error("event is required");
  const now = Date.now();
  const toMs = input.to ? new Date(input.to).getTime() : now;
  const fromMs = input.from ? new Date(input.from).getTime() : toMs - 24 * 60 * 60 * 1000;
  const fromISO = new Date(fromMs).toISOString();
  const toISO = new Date(toMs).toISOString();
  const limit = Math.min(Math.max(input.limit ?? 200, 1), 1000);
  const admin = await adminClient();
  const rows = await selectRows<Array<{ id: string; created_at: string; path: string | null; session_id: string | null; source: string | null; properties: unknown }>>(
    admin.from("analytics_events").select("id, created_at, path, session_id, source, properties").eq("event_name", input.event).eq("bot", false).gte("created_at", fromISO).lte("created_at", toISO).order("created_at", { ascending: false }).limit(limit),
    [],
    6_000,
  );
  const totalCount = await countRows("analytics_events", (q) => q.eq("event_name", input.event).eq("bot", false).gte("created_at", fromISO).lte("created_at", toISO));
  const pathMap = new Map<string, number>();
  const sessions = new Set<string>();
  const timeline = new Map<string, number>();
  for (const r of rows) {
    const p = r.path ?? "(none)";
    pathMap.set(p, (pathMap.get(p) ?? 0) + 1);
    if (r.session_id) sessions.add(r.session_id);
    const bucket = new Date(r.created_at);
    bucket.setMinutes(0, 0, 0);
    const key = bucket.toISOString();
    timeline.set(key, (timeline.get(key) ?? 0) + 1);
  }
  return {
    event: input.event,
    range: { from: fromISO, to: toISO },
    total_in_range: totalCount || rows.length,
    returned: rows.length,
    unique_sessions_sample: sessions.size,
    top_paths: Array.from(pathMap.entries()).map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count).slice(0, 20),
    timeline: Array.from(timeline.entries()).map(([bucket, count]) => ({ bucket, count })).sort((a, b) => (a.bucket < b.bucket ? -1 : 1)),
    rows: rows.map((r) => ({ id: r.id, created_at: r.created_at, path: r.path, session_id: r.session_id, source: r.source, properties_json: r.properties ? JSON.stringify(r.properties) : null })),
  };
}