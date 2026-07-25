import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import {
  clearValuationCache,
  humbleworthBreakerInternals,
  humbleworthUpstreamStatus,
  valuationCacheStats,
} from "@/lib/dropped-domains.functions";

export type UpstreamEvent = {
  id: string;
  from_state: string | null;
  to_state: string;
  consecutive_failures: number;
  cooldown_ms: number | null;
  reason: string | null;
  webhook_status: string | null;
  webhook_error: string | null;
  created_at: string;
};

export type CacheStats = {
  hits: number;
  misses: number;
  evictions: number;
  expired: number;
  hitRate: number | null;
  size: number;
  max: number;
  clearedAt: number | null;
};

export type ValuationHealth = {
  isAdmin: boolean;
  healthy: boolean;
  unhealthyUntil: number | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastProbeAt: number | null;
  cacheSize: number;
  inFlightBatches: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  successCount24h: number;
  recentEvents: UpstreamEvent[];
  alertWebhookUrl: string | null;
  cacheStats: CacheStats;
};

export const getValuationHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ValuationHealth> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const status = humbleworthUpstreamStatus();

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [{ data: lastSuccess }, { data: lastFailure }, { count }, { data: events }, { data: webhookSetting }] = await Promise.all([
      context.supabase
        .from("domain_valuation_history")
        .select("recorded_at")
        .eq("source", "humbleworth")
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase
        .from("domain_valuation_history")
        .select("recorded_at")
        .eq("source", "domainry-fallback")
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase
        .from("domain_valuation_history")
        .select("id", { count: "exact", head: true })
        .eq("source", "humbleworth")
        .gte("recorded_at", since),
      context.supabase
        .from("humbleworth_upstream_events")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),
      context.supabase
        .from("platform_settings")
        .select("value")
        .eq("key", "humbleworth_alert_webhook_url")
        .maybeSingle(),
    ]);

    const rawWebhook = webhookSetting?.value;
    const alertWebhookUrl =
      typeof rawWebhook === "string" && rawWebhook.length > 0 ? rawWebhook : null;

    return {
      isAdmin: true,
      ...status,
      lastSuccessAt: lastSuccess?.recorded_at ?? null,
      lastFailureAt: lastFailure?.recorded_at ?? null,
      successCount24h: count ?? 0,
      recentEvents: (events ?? []) as UpstreamEvent[],
      alertWebhookUrl,
      cacheStats: valuationCacheStats(),
    };
  });

export const clearValuationCacheFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const result = clearValuationCache();
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "valuation_cache.clear",
        actor_id: context.userId,
        target_type: "humbleworth_cache",
        details: { cleared: result.cleared },
      });
    } catch {
      // audit is best-effort
    }
    return result;
  });



const webhookInput = z.object({
  url: z.string().trim().max(500).refine((v) => v === "" || /^https?:\/\//i.test(v), {
    message: "Must be an http(s) URL or empty",
  }),
});

export const setValuationAlertWebhook = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => webhookInput.parse(d))
  .handler(async ({ data, context }) => {
    const url = data.url.trim();
    const { error } = await context.supabase.from("platform_settings").upsert(
      {
        key: "humbleworth_alert_webhook_url",
        value: url,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) throw error;
    return { url: url || null };
  });

export const testValuationAlertWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");
    const { data: setting } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", "humbleworth_alert_webhook_url")
      .maybeSingle();
    const url = typeof setting?.value === "string" ? setting.value : "";
    if (!url) return { ok: false, status: null, error: "No webhook URL configured" };
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5_000);
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "domainry",
          event: "humbleworth.test",
          at: new Date().toISOString(),
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      return { ok: res.ok, status: res.status, error: res.ok ? null : `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, status: null, error: (e as Error).message.slice(0, 300) };
    }
  });

export type HumbleworthBreakerInternals = Awaited<ReturnType<typeof humbleworthBreakerInternals>> & {
  recentTransitions: Array<{
    id: string;
    from_state: string | null;
    to_state: string;
    consecutive_failures: number;
    cooldown_ms: number | null;
    reason: string | null;
    webhook_status: string | null;
    webhook_error: string | null;
    created_at: string;
  }>;
  summary: {
    healthyStreakSince: string | null;
    lastCooldownEnteredAt: string | null;
    lastRecoveryAt: string | null;
    transitionsLast24h: number;
  };
};

// Admin-only extended breaker diagnostics. Returns raw internal counters,
// next retry / probe timestamps, tuning, and the last 50 state transitions
// with reasons. Intended for the admin ops console — not exposed publicly.
export const getHumbleworthBreakerInternals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HumbleworthBreakerInternals> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const internals = await humbleworthBreakerInternals();
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [{ data: events }, { count: transitionsLast24h }] = await Promise.all([
      context.supabase
        .from("humbleworth_upstream_events")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
      context.supabase
        .from("humbleworth_upstream_events")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since),
    ]);

    const rows = (events ?? []) as HumbleworthBreakerInternals["recentTransitions"];
    const lastRecovery = rows.find((r) => r.to_state === "healthy") ?? null;
    const lastCooldown = rows.find((r) => r.to_state === "cooldown") ?? null;
    const healthyStreakSince =
      internals.state === "healthy" ? lastRecovery?.created_at ?? null : null;

    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "humbleworth.breaker_internals.view",
        actor_id: context.userId,
        target_type: "humbleworth_breaker",
        details: { state: internals.state, consecutiveFailures: internals.consecutiveFailures },
      });
    } catch {
      // audit is best-effort
    }

    return {
      ...internals,
      recentTransitions: rows,
      summary: {
        healthyStreakSince,
        lastCooldownEnteredAt: lastCooldown?.created_at ?? null,
        lastRecoveryAt: lastRecovery?.created_at ?? null,
        transitionsLast24h: transitionsLast24h ?? 0,
      },
    };
  });


export type ValuationChartPoint = { hour: string; label: string; failures: number; cooldowns: number };
export type ValuationCooldownPoint = { at: string; label: string; seconds: number };

export type ValuationChartsData = {
  hourly: ValuationChartPoint[];
  cooldowns: ValuationCooldownPoint[];
  totals: { failures: number; cooldownEvents: number; recoveries: number };
};

// Admin-only: derive 24h chart series from humbleworth_upstream_events.
export const getValuationHealthCharts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ValuationChartsData> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const now = Date.now();
    const since = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const { data: events } = await context.supabase
      .from("humbleworth_upstream_events")
      .select("to_state, consecutive_failures, cooldown_ms, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: true });

    const rows = (events ?? []) as Array<{
      to_state: string;
      consecutive_failures: number;
      cooldown_ms: number | null;
      created_at: string;
    }>;

    // 24 hourly buckets ending at current hour.
    const buckets: ValuationChartPoint[] = [];
    const hourMs = 60 * 60 * 1000;
    const endHour = Math.floor(now / hourMs) * hourMs;
    for (let i = 23; i >= 0; i--) {
      const t = endHour - i * hourMs;
      const d = new Date(t);
      buckets.push({
        hour: d.toISOString(),
        label: `${String(d.getHours()).padStart(2, "0")}h`,
        failures: 0,
        cooldowns: 0,
      });
    }
    const idxFor = (iso: string) => {
      const t = Math.floor(new Date(iso).getTime() / hourMs) * hourMs;
      const i = 23 - Math.round((endHour - t) / hourMs);
      return i >= 0 && i < 24 ? i : -1;
    };

    let totalFailures = 0;
    let cooldownEvents = 0;
    let recoveries = 0;
    const cooldowns: ValuationCooldownPoint[] = [];

    for (const r of rows) {
      const i = idxFor(r.created_at);
      if (i < 0) continue;
      if (r.to_state === "cooldown") {
        buckets[i].cooldowns += 1;
        buckets[i].failures = Math.max(buckets[i].failures, r.consecutive_failures || 0);
        totalFailures += r.consecutive_failures || 0;
        cooldownEvents += 1;
        if (r.cooldown_ms && r.cooldown_ms > 0) {
          const d = new Date(r.created_at);
          cooldowns.push({
            at: r.created_at,
            label: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
            seconds: Math.round(r.cooldown_ms / 1000),
          });
        }
      } else if (r.to_state === "healthy") {
        recoveries += 1;
      }
    }

    return {
      hourly: buckets,
      cooldowns,
      totals: { failures: totalFailures, cooldownEvents, recoveries },
    };
  });




