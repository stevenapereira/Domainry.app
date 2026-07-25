import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";

export type Registrar = "namecheap" | "godaddy" | "dynadot" | "porkbun" | "sav";

export const REGISTRARS: { id: Registrar; label: string }[] = [
  { id: "namecheap", label: "Namecheap" },
  { id: "godaddy", label: "GoDaddy" },
  { id: "dynadot", label: "Dynadot" },
  { id: "porkbun", label: "Porkbun" },
  { id: "sav", label: "Sav" },
];

const styleOverrideSchema = z.object({
  icon: z.string().max(64).nullable().optional(),
  font: z.string().max(64).nullable().optional(),
  hue: z.number().min(0).max(360).nullable().optional(),
  saturation: z.number().min(0).max(100).nullable().optional(),
  monogram: z.string().max(3).nullable().optional(),
});
export type StyleOverridePayload = z.infer<typeof styleOverrideSchema>;

// HumbleWorth public appraisal — links to their tool for a manual second opinion.
// Actual numeric valuations are pulled server-side via refreshValuations.
export function valuationUrl(domain: string) {
  return `https://humbleworth.com/appraisals?domains=${encodeURIComponent(domain)}`;
}

type RawValuation = {
  domain: string;
  auction?: number | null;
  marketplace?: number | null;
  brokerage?: number | null;
};

type ValuationFetchResult = {
  valuations: RawValuation[] | null;
  error: string | null;
  outage: boolean;
};

// Try multiple endpoint variants in case one Cloudflare edge is failing SSL.
// We rotate through them per-attempt; if their primary edge is down, the
// www / apex often terminates on a different pop and succeeds.
const HUMBLEWORTH_ENDPOINTS = [
  "https://valuation.humbleworth.com/api/valuation",
  "https://www.humbleworth.com/api/valuation",
  "https://humbleworth.com/api/valuation",
];
const HUMBLEWORTH_RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);
// Keep last-known-good valuations for 30 days before we allow the heuristic
// fallback to overwrite them — protects real numbers during upstream outages.
const VALUATION_STALE_MS = 30 * 24 * 60 * 60 * 1000;

function isHumbleworthOutage(message: string | null, status?: number) {
  if (status && [520, 521, 522, 523, 524, 525, 526, 527, 530].includes(status)) return true;
  const msg = (message ?? "").toLowerCase();
  return (
    msg.includes("ssl") ||
    msg.includes("handshake") ||
    msg.includes("cloudflare") ||
    msg.includes("unexpected_eof") ||
    msg.includes("eof occurred") ||
    msg.includes("fetch failed") ||
    msg.includes("525")
  );
}

function niceRound(value: number) {
  if (value >= 10_000) return Math.round(value / 500) * 500;
  if (value >= 2_000) return Math.round(value / 100) * 100;
  if (value >= 500) return Math.round(value / 50) * 50;
  return Math.max(100, Math.round(value / 10) * 10);
}

function fallbackValuation(domain: string): RawValuation {
  const [rawSld = "", tld = ""] = domain.toLowerCase().split(".");
  const sld = rawSld.replace(/[^a-z0-9]/g, "");
  const len = sld.length || 10;
  const tldFactor: Record<string, number> = { com: 2.4, ai: 2.0, io: 1.55, co: 1.25 };
  const lengthFactor = len <= 3 ? 18 : len === 4 ? 9 : len === 5 ? 5 : len <= 7 ? 2.4 : len <= 10 ? 1.35 : 1;
  const cleanFactor = rawSld === sld ? 1.18 : 0.85;
  const keywordFactor = /(ai|crypto|coin|data|cloud|tech|pay|bank|health|shop|store|home|travel|green|energy|legal|media|labs|vault|market|capital|finance|fit|game|sport)/.test(sld)
    ? 1.45
    : 1;
  const vowelFactor = /[aeiou]/.test(sld) ? 1.08 : 0.92;
  const marketplace = niceRound(180 * (tldFactor[tld] ?? 1) * lengthFactor * cleanFactor * keywordFactor * vowelFactor);
  return {
    domain: domain.toLowerCase(),
    auction: niceRound(marketplace * 0.45),
    marketplace,
    brokerage: niceRound(marketplace * 1.75),
  };
}

// --- Circuit breaker with auto-recovery probe -----------------------------
// When Humbleworth's edge is broken, repeatedly hammering it wastes 25 s per
// call and cascades into slow admin actions. We track upstream health in
// memory: on outage we mark it unhealthy for a cooldown window and, on the
// next call, run one cheap probe against a single endpoint. If the probe
// succeeds we immediately flip back to live results — no manual reset.
type BreakerState = {
  unhealthyUntil: number;   // epoch ms; 0 = healthy
  consecutiveFailures: number;
  lastError: string | null;
  lastProbeAt: number;
};
const breaker: BreakerState = {
  unhealthyUntil: 0,
  consecutiveFailures: 0,
  lastError: null,
  lastProbeAt: 0,
};
const BREAKER_MIN_COOLDOWN_MS_DEFAULT = 60_000;    // 1 min after first failure
const BREAKER_MAX_COOLDOWN_MS_DEFAULT = 15 * 60_000; // cap at 15 min
const BREAKER_PROBE_INTERVAL_MS = 30_000;  // re-probe at most every 30 s while open

// Admin-tunable retry / backoff / cooldown, persisted in platform_settings.
// Loaded lazily with a short in-memory cache so hot paths don't hit the DB
// on every fetch. Missing keys fall back to the compile-time defaults below.
export type HumbleworthTuning = {
  maxAttempts: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  cooldownMinMs: number;
  cooldownMaxMs: number;
};
const HUMBLEWORTH_TUNING_DEFAULTS: HumbleworthTuning = {
  maxAttempts: HUMBLEWORTH_ENDPOINTS.length * 2,
  backoffBaseMs: 500,
  backoffMaxMs: 4000,
  cooldownMinMs: BREAKER_MIN_COOLDOWN_MS_DEFAULT,
  cooldownMaxMs: BREAKER_MAX_COOLDOWN_MS_DEFAULT,
};
export const HUMBLEWORTH_TUNING_KEYS = {
  maxAttempts: "humbleworth_max_attempts",
  backoffBaseMs: "humbleworth_backoff_base_ms",
  backoffMaxMs: "humbleworth_backoff_max_ms",
  cooldownMinMs: "humbleworth_cooldown_min_ms",
  cooldownMaxMs: "humbleworth_cooldown_max_ms",
} as const;

let tuningCache: { value: HumbleworthTuning; expiresAt: number } | null = null;
const TUNING_CACHE_TTL_MS = 60_000;

function coerceInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

async function loadHumbleworthTuning(): Promise<HumbleworthTuning> {
  const now = Date.now();
  if (tuningCache && tuningCache.expiresAt > now) return tuningCache.value;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("platform_settings")
      .select("key, value")
      .in("key", Object.values(HUMBLEWORTH_TUNING_KEYS));
    const map = new Map((data ?? []).map((r) => [r.key, r.value]));
    const value: HumbleworthTuning = {
      maxAttempts: coerceInt(map.get(HUMBLEWORTH_TUNING_KEYS.maxAttempts), HUMBLEWORTH_TUNING_DEFAULTS.maxAttempts, 1, 30),
      backoffBaseMs: coerceInt(map.get(HUMBLEWORTH_TUNING_KEYS.backoffBaseMs), HUMBLEWORTH_TUNING_DEFAULTS.backoffBaseMs, 50, 60_000),
      backoffMaxMs: coerceInt(map.get(HUMBLEWORTH_TUNING_KEYS.backoffMaxMs), HUMBLEWORTH_TUNING_DEFAULTS.backoffMaxMs, 100, 120_000),
      cooldownMinMs: coerceInt(map.get(HUMBLEWORTH_TUNING_KEYS.cooldownMinMs), HUMBLEWORTH_TUNING_DEFAULTS.cooldownMinMs, 1_000, 60 * 60_000),
      cooldownMaxMs: coerceInt(map.get(HUMBLEWORTH_TUNING_KEYS.cooldownMaxMs), HUMBLEWORTH_TUNING_DEFAULTS.cooldownMaxMs, 1_000, 24 * 60 * 60_000),
    };
    if (value.backoffMaxMs < value.backoffBaseMs) value.backoffMaxMs = value.backoffBaseMs;
    if (value.cooldownMaxMs < value.cooldownMinMs) value.cooldownMaxMs = value.cooldownMinMs;
    tuningCache = { value, expiresAt: now + TUNING_CACHE_TTL_MS };
    return value;
  } catch {
    return HUMBLEWORTH_TUNING_DEFAULTS;
  }
}

export function invalidateHumbleworthTuningCache() {
  tuningCache = null;
}

function markUpstreamHealthy() {
  const wasUnhealthy = breaker.unhealthyUntil > Date.now();
  breaker.unhealthyUntil = 0;
  breaker.consecutiveFailures = 0;
  breaker.lastError = null;
  if (wasUnhealthy) {
    void emitBreakerTransition("cooldown", "healthy", null, "Humbleworth probe succeeded — live valuations resumed");
  }
}
function markUpstreamUnhealthy(error: string | null, tuning: HumbleworthTuning) {
  const wasHealthy = breaker.unhealthyUntil <= Date.now();
  breaker.consecutiveFailures += 1;
  breaker.lastError = error;
  const cooldown = Math.min(
    tuning.cooldownMaxMs,
    tuning.cooldownMinMs * 2 ** Math.min(breaker.consecutiveFailures - 1, 4),
  );
  breaker.unhealthyUntil = Date.now() + cooldown;
  if (wasHealthy) {
    void emitBreakerTransition("healthy", "cooldown", cooldown, error);
  }
}

// ---- Breaker state-transition alerting -------------------------------------
// Fires once per transition (healthy ↔ cooldown). Logs a row to
// humbleworth_upstream_events and, if configured, POSTs to an admin webhook.
// Stateless workers may briefly double-fire across cold starts — the log
// row + insert timestamp lets the dashboard dedupe when rendering.
async function emitBreakerTransition(
  fromState: "healthy" | "cooldown",
  toState: "healthy" | "cooldown",
  cooldownMs: number | null,
  reason: string | null,
) {
  // Skip alerting side-effects in tests — no supabase, no webhook.
  if (process.env.VITEST) return;
  try {

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let webhookStatus: string | null = null;
    let webhookError: string | null = null;
    try {
      const { data: setting } = await supabaseAdmin
        .from("platform_settings")
        .select("value")
        .eq("key", "humbleworth_alert_webhook_url")
        .maybeSingle();
      const raw = setting?.value;
      const url = typeof raw === "string" ? raw : typeof raw === "object" && raw ? String((raw as { url?: string }).url ?? "") : "";
      if (url && /^https?:\/\//i.test(url)) {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 5_000);
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              source: "domainry",
              event: "humbleworth.upstream_transition",
              from: fromState,
              to: toState,
              consecutive_failures: breaker.consecutiveFailures,
              cooldown_ms: cooldownMs,
              reason,
              at: new Date().toISOString(),
            }),
            signal: ac.signal,
          });
          webhookStatus = String(res.status);
          if (!res.ok) webhookError = `HTTP ${res.status}`;
        } catch (e) {
          webhookStatus = "error";
          webhookError = (e as Error).message.slice(0, 500);
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (e) {
      webhookError = (e as Error).message.slice(0, 500);
    }
    await supabaseAdmin.from("humbleworth_upstream_events").insert({
      from_state: fromState,
      to_state: toState,
      consecutive_failures: breaker.consecutiveFailures,
      cooldown_ms: cooldownMs,
      reason,
      webhook_status: webhookStatus,
      webhook_error: webhookError,
    });
  } catch {
    // never let alerting failures break the valuation fetch path
  }
}


async function probeHumbleworth(): Promise<boolean> {
  breaker.lastProbeAt = Date.now();
  for (const endpoint of HUMBLEWORTH_ENDPOINTS) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5_000);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "accept-encoding": "identity",
          "user-agent": "Mozilla/5.0 (compatible; DomainryBot/1.0; +https://domainry.app)",
        },
        body: JSON.stringify({ domains: ["example.com"] }),
        signal: ac.signal,
      }).finally(() => clearTimeout(timer));
      // Any non-5xx/non-retryable response means SSL + edge are back up,
      // even if the payload for example.com is empty.
      if (res.ok || (!HUMBLEWORTH_RETRYABLE.has(res.status) && res.status < 500)) {
        return true;
      }
    } catch {
      // try next endpoint
    }
  }
  return false;
}

async function fetchHumbleworthValuations(domains: string[]): Promise<ValuationFetchResult> {
  const tuning = await loadHumbleworthTuning();
  // Breaker open? Do a single cheap probe before spending 25 s × N attempts.
  const now = Date.now();
  if (breaker.unhealthyUntil > now) {
    const canProbe = now - breaker.lastProbeAt > BREAKER_PROBE_INTERVAL_MS;
    if (!canProbe) {
      return {
        valuations: null,
        error: breaker.lastError ?? "Humbleworth upstream is temporarily unavailable",
        outage: true,
      };
    }
    const recovered = await probeHumbleworth();
    if (!recovered) {
      // Extend cooldown a bit and skip the expensive fetch this round.
      markUpstreamUnhealthy(breaker.lastError, tuning);
      return {
        valuations: null,
        error: breaker.lastError ?? "Humbleworth upstream still unavailable",
        outage: true,
      };
    }
    // Probe succeeded — clear the breaker and fall through to live fetch.
    markUpstreamHealthy();
  }

  let lastError: string | null = null;
  let outage = false;
  const maxAttempts = Math.max(1, tuning.maxAttempts);
  const backoffFor = (attempt: number) =>
    Math.min(tuning.backoffMaxMs, tuning.backoffBaseMs * 2 ** attempt) * (0.75 + Math.random() * 0.5);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const endpoint = HUMBLEWORTH_ENDPOINTS[attempt % HUMBLEWORTH_ENDPOINTS.length];
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 25_000);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "accept-encoding": "identity",
          "user-agent": "Mozilla/5.0 (compatible; DomainryBot/1.0; +https://domainry.app)",
        },
        body: JSON.stringify({ domains }),
        signal: ac.signal,
      }).finally(() => clearTimeout(timer));

      if (HUMBLEWORTH_RETRYABLE.has(res.status)) {
        lastError = `Humbleworth returned ${res.status}`;
        outage = outage || isHumbleworthOutage(lastError, res.status);
        await new Promise((r) => setTimeout(r, backoffFor(attempt)));
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        lastError = `Humbleworth returned ${res.status}${body ? `: ${body.slice(0, 160)}` : ""}`;
        outage = outage || isHumbleworthOutage(lastError, res.status);
        await new Promise((r) => setTimeout(r, Math.min(tuning.backoffBaseMs, 300) * (0.75 + Math.random() * 0.5)));
        continue;
      }
      const payload = (await res.json()) as { valuations?: RawValuation[] };
      // Live results — clear any breaker state so subsequent calls go direct.
      markUpstreamHealthy();
      return { valuations: payload.valuations ?? [], error: null, outage: false };
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Humbleworth fetch failed";
      outage = outage || isHumbleworthOutage(lastError);
      await new Promise((r) => setTimeout(r, backoffFor(attempt)));
    }
  }
  // All attempts failed — open the breaker so we don't waste time next call,
  // and let the caller decide whether to fall back to heuristic estimates.
  markUpstreamUnhealthy(lastError, tuning);
  return { valuations: null, error: lastError ?? "Humbleworth valuation fetch failed", outage };
}

// Exposed so admin diagnostics can display current upstream health.
export function humbleworthUpstreamStatus() {
  return {
    healthy: breaker.unhealthyUntil <= Date.now(),
    unhealthyUntil: breaker.unhealthyUntil || null,
    consecutiveFailures: breaker.consecutiveFailures,
    lastError: breaker.lastError,
    lastProbeAt: breaker.lastProbeAt || null,
    cacheSize: valuationCache.size,
    inFlightBatches: inFlightBatches.size,
  };
}

// Extended breaker internals — admin only. Exposes raw counters, next
// retry / probe timestamps, tuning in effect, and the fixed probe interval.
// Kept separate from humbleworthUpstreamStatus() so the shared public shape
// stays stable for the public /api/public/health endpoint.
export async function humbleworthBreakerInternals() {
  const tuning = await loadHumbleworthTuning();
  const now = Date.now();
  const open = breaker.unhealthyUntil > now;
  const nextRetryAt = open ? breaker.unhealthyUntil : null;
  const nextProbeEligibleAt = open
    ? Math.max(now, (breaker.lastProbeAt || 0) + BREAKER_PROBE_INTERVAL_MS)
    : null;
  // Cooldown that WOULD be applied on the next failure (mirrors markUpstreamUnhealthy).
  const projectedCooldownMs = Math.min(
    tuning.cooldownMaxMs,
    tuning.cooldownMinMs * 2 ** Math.min(breaker.consecutiveFailures, 4),
  );
  return {
    state: open ? "cooldown" : ("healthy" as const),
    consecutiveFailures: breaker.consecutiveFailures,
    lastError: breaker.lastError,
    lastProbeAt: breaker.lastProbeAt || null,
    unhealthyUntil: breaker.unhealthyUntil || null,
    nextRetryAt,
    nextRetryInMs: nextRetryAt ? Math.max(0, nextRetryAt - now) : 0,
    nextProbeEligibleAt,
    nextProbeInMs: nextProbeEligibleAt ? Math.max(0, nextProbeEligibleAt - now) : 0,
    probeIntervalMs: BREAKER_PROBE_INTERVAL_MS,
    projectedCooldownMs,
    tuning,
    cacheSize: valuationCache.size,
    inFlightBatches: inFlightBatches.size,
    checkedAt: new Date(now).toISOString(),
  };
}


// --- Per-domain TTL cache + in-flight coalescing --------------------------
// Two problems this solves:
//  1) Repeat calls for the same domains (admin re-clicks "Update", multiple
//     users hitting /drops) previously each cost a full Humbleworth round
//     trip. Cache successful results for 10 minutes so we return instantly.
//  2) Concurrent callers requesting overlapping batches all fired separate
//     HTTPs simultaneously. Coalesce identical in-flight batches so only
//     one request goes upstream at a time.
type CachedValuation = { value: RawValuation; expiresAt: number };
const VALUATION_CACHE_TTL_MS = 10 * 60_000; // 10 min for successful lookups
const VALUATION_NEGATIVE_TTL_MS = 2 * 60_000; // 2 min for "no data" replies
const VALUATION_CACHE_MAX = 5_000;            // simple LRU-ish bound
const valuationCache = new Map<string, CachedValuation>();
const inFlightBatches = new Map<string, Promise<Awaited<ReturnType<typeof fetchHumbleworthValuations>>>>();

// Cache hit/miss counters (module-scope, reset with clearValuationCache).
const cacheStats = {
  hits: 0,
  misses: 0,
  evictions: 0,
  expired: 0,
  clearedAt: null as number | null,
};

function cacheGet(domain: string): RawValuation | undefined {
  const hit = valuationCache.get(domain);
  if (!hit) {
    cacheStats.misses += 1;
    return undefined;
  }
  if (hit.expiresAt < Date.now()) {
    valuationCache.delete(domain);
    cacheStats.expired += 1;
    cacheStats.misses += 1;
    return undefined;
  }
  cacheStats.hits += 1;
  // refresh recency (Map preserves insertion order → cheap LRU)
  valuationCache.delete(domain);
  valuationCache.set(domain, hit);
  return hit.value;
}
function cacheSet(domain: string, value: RawValuation, ttlMs: number) {
  if (valuationCache.size >= VALUATION_CACHE_MAX) {
    const oldest = valuationCache.keys().next().value;
    if (oldest) {
      valuationCache.delete(oldest);
      cacheStats.evictions += 1;
    }
  }
  valuationCache.set(domain, { value, expiresAt: Date.now() + ttlMs });
}
export function clearValuationCache() {
  const size = valuationCache.size;
  valuationCache.clear();
  cacheStats.hits = 0;
  cacheStats.misses = 0;
  cacheStats.evictions = 0;
  cacheStats.expired = 0;
  cacheStats.clearedAt = Date.now();
  return { cleared: size };
}
export function valuationCacheStats() {
  const total = cacheStats.hits + cacheStats.misses;
  return {
    hits: cacheStats.hits,
    misses: cacheStats.misses,
    evictions: cacheStats.evictions,
    expired: cacheStats.expired,
    hitRate: total > 0 ? cacheStats.hits / total : null,
    size: valuationCache.size,
    max: VALUATION_CACHE_MAX,
    clearedAt: cacheStats.clearedAt,
  };
}

// Test-only seams. Not part of the public API; guarded by the VITEST flag so
// production paths cannot accidentally reset live breaker/cache state.
export const __humbleworthTesting = {
  reset() {
    breaker.unhealthyUntil = 0;
    breaker.consecutiveFailures = 0;
    breaker.lastError = null;
    breaker.lastProbeAt = 0;
    valuationCache.clear();
    inFlightBatches.clear();
    cacheStats.hits = 0;
    cacheStats.misses = 0;
    cacheStats.evictions = 0;
    cacheStats.expired = 0;
    cacheStats.clearedAt = null;
    tuningCache = null;
  },
  markUnhealthy(error: string | null, tuning?: Partial<HumbleworthTuning>) {
    markUpstreamUnhealthy(error, { ...HUMBLEWORTH_TUNING_DEFAULTS, ...tuning });
  },
  markHealthy() { markUpstreamHealthy(); },
  breakerSnapshot() { return { ...breaker }; },
  cacheSet(domain: string, value: RawValuation, ttlMs = VALUATION_CACHE_TTL_MS) {
    cacheSet(domain, value, ttlMs);
  },
  cacheGet(domain: string) { return cacheGet(domain); },
  cacheRawSize() { return valuationCache.size; },
  cacheMax: VALUATION_CACHE_MAX,
  defaults: HUMBLEWORTH_TUNING_DEFAULTS,
};


export async function fetchHumbleworthValuationsCached(
  requested: string[],
): ReturnType<typeof fetchHumbleworthValuations> {
  const domains = Array.from(new Set(requested.map((d) => d.toLowerCase())));

  // 1) Serve everything we can from cache.
  const cached: RawValuation[] = [];
  const missing: string[] = [];
  for (const d of domains) {
    const hit = cacheGet(d);
    if (hit) cached.push(hit);
    else missing.push(d);
  }
  if (missing.length === 0) {
    return { valuations: cached, error: null, outage: false };
  }


  // 2) Coalesce identical in-flight batches (same sorted domain list).
  const key = missing.slice().sort().join(",");
  let inflight = inFlightBatches.get(key);
  if (!inflight) {
    inflight = (async () => {
      try {
        return await fetchHumbleworthValuations(missing);
      } finally {
        inFlightBatches.delete(key);
      }
    })();
    inFlightBatches.set(key, inflight);
  }
  const fresh = await inflight;

  // 3) Cache successful values; short negative TTL for empty upstream replies.
  if (fresh.valuations) {
    const returned = new Set<string>();
    for (const v of fresh.valuations) {
      const d = v.domain.toLowerCase();
      returned.add(d);
      const hasNumber = v.auction != null || v.marketplace != null || v.brokerage != null;
      cacheSet(d, { ...v, domain: d }, hasNumber ? VALUATION_CACHE_TTL_MS : VALUATION_NEGATIVE_TTL_MS);
    }
    for (const d of missing) {
      if (!returned.has(d)) {
        cacheSet(d, { domain: d, auction: null, marketplace: null, brokerage: null }, VALUATION_NEGATIVE_TTL_MS);
      }
    }
    return { valuations: [...cached, ...fresh.valuations], error: null, outage: false };
  }

  // Upstream failure: return whatever we had cached + surface the error so
  // the caller can fall back to heuristic estimates. Don't poison the cache
  // with failure state — the breaker already prevents repeat hammering.
  return { valuations: cached.length > 0 ? cached : null, error: fresh.error, outage: fresh.outage };
}

function normalizeValuation(v: RawValuation) {
  return {
    domain: v.domain.toLowerCase(),
    auction: v.auction != null ? Math.round(v.auction) : null,
    marketplace: v.marketplace != null ? Math.round(v.marketplace) : null,
    brokerage: v.brokerage != null ? Math.round(v.brokerage) : null,
  };
}

async function latestValuationSources(domains: string[]) {
  if (domains.length === 0) return new Map<string, string>();
  const supabase = publicClient();
  const { data } = await supabase
    .from("domain_valuation_history")
    .select("domain, source, recorded_at")
    .in("domain", domains)
    .order("recorded_at", { ascending: false })
    .limit(1000);
  const map = new Map<string, string>();
  for (const row of data ?? []) {
    if (!map.has(row.domain)) map.set(row.domain, row.source);
  }
  return map;
}

async function storeValuationRows(
  supabaseAdmin: ReturnType<typeof publicClient>,
  rows: RawValuation[],
  byDomain: Map<string, string>,
  source: "humbleworth" | "domainry-fallback",
) {
  const now = new Date().toISOString();
  let updated = 0;
  for (const raw of rows) {
    const v = normalizeValuation(raw);
    const id = byDomain.get(v.domain);
    if (!id) continue;
    const { error: upErr } = await supabaseAdmin
      .from("dropped_domains")
      .update({
        valuation_auction: v.auction,
        valuation_marketplace: v.marketplace,
        valuation_brokerage: v.brokerage,
        valuation_updated_at: now,
      })
      .eq("id", id);
    if (upErr) {
      console.error("valuation update failed", id, upErr.message);
      continue;
    }
    updated += 1;
    await supabaseAdmin.from("domain_valuation_history").insert({
      dropped_domain_id: id,
      domain: v.domain,
      valuation_auction: v.auction,
      valuation_marketplace: v.marketplace,
      valuation_brokerage: v.brokerage,
      source,
      recorded_at: now,
    });
  }
  return updated;
}

async function fetchAndStoreValuations(
  supabaseAdmin: ReturnType<typeof publicClient>,
  domains: string[],
  byDomain: Map<string, string>,
) {
  const fetched = await fetchHumbleworthValuationsCached(domains);

  // Load current row state so we can protect last-known-good values from
  // being clobbered by heuristic fallbacks during upstream outages.
  const ids = Array.from(byDomain.values());
  const { data: existingRows } = await supabaseAdmin
    .from("dropped_domains")
    .select("id, domain, valuation_marketplace, valuation_updated_at")
    .in("id", ids);
  const existingByDomain = new Map<string, { marketplace: number | null; updatedAt: string | null }>();
  for (const row of existingRows ?? []) {
    existingByDomain.set(row.domain, {
      marketplace: row.valuation_marketplace ?? null,
      updatedAt: row.valuation_updated_at ?? null,
    });
  }
  const hasFreshValue = (domain: string) => {
    const row = existingByDomain.get(domain);
    if (!row || row.marketplace == null || !row.updatedAt) return false;
    return Date.now() - new Date(row.updatedAt).getTime() < VALUATION_STALE_MS;
  };

  if (!fetched.valuations) {
    // Only compute fallback for domains that do NOT have a recent value.
    // Everything else keeps its last-known-good number.
    const needsFallback = domains.filter((d) => !hasFreshValue(d.toLowerCase()));
    const fallbackRows = needsFallback.map(fallbackValuation);
    const updated = fallbackRows.length
      ? await storeValuationRows(supabaseAdmin, fallbackRows, byDomain, "domainry-fallback")
      : 0;
    return {
      updated,
      fallback: updated > 0,
      preserved: domains.length - needsFallback.length,
      error: fetched.outage
        ? "Humbleworth is failing at their edge — last-known-good values kept; only new/stale domains use backup estimates."
        : fetched.error,
    };
  }

  const returned = new Set(fetched.valuations.map((v) => v.domain.toLowerCase()));
  const missing = domains.filter((domain) => !returned.has(domain.toLowerCase()));
  const missingNeedsFallback = missing.filter((d) => !hasFreshValue(d.toLowerCase()));
  const humbleUpdated = await storeValuationRows(supabaseAdmin, fetched.valuations, byDomain, "humbleworth");
  const fallbackUpdated = missingNeedsFallback.length
    ? await storeValuationRows(supabaseAdmin, missingNeedsFallback.map(fallbackValuation), byDomain, "domainry-fallback")
    : 0;
  return {
    updated: humbleUpdated + fallbackUpdated,
    fallback: fallbackUpdated > 0,
    preserved: missing.length - missingNeedsFallback.length,
    error: fallbackUpdated > 0 ? "Humbleworth returned no estimate for some domains, so backup estimates were used." : null,
  };
}


function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

// Read the admin-configured default registrar for newly imported drops.
// Falls back to "namecheap" when unset or invalid.
async function readDefaultRegistrarValue(): Promise<Registrar> {
  try {
    // platform_settings is admin-only under RLS, so the publishable/anon
    // client returns no rows and every import silently fell back to the
    // "namecheap" default. Read as service role — this is an internal
    // server-side lookup, not user data.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("platform_settings")
      .select("value")
      .eq("key", "default_registrar")
      .maybeSingle();
    const raw = (data as { value?: unknown } | null)?.value;
    const v = typeof raw === "string" ? raw : (raw as { registrar?: string } | null)?.registrar;
    return REGISTRARS.some((r) => r.id === v) ? (v as Registrar) : "namecheap";
  } catch {
    return "namecheap";
  }
}


// Consistent tracking parameters appended to every outbound registration
// link — lets you see in analytics which domain / page drove the click.
function isDynadotSearchUrl(url: URL) {
  return url.hostname === "www.dynadot.com" && url.pathname === "/domain/search";
}

function withoutDynadotBlockingParams(url: string) {
  const u = new URL(url);
  if (!isDynadotSearchUrl(u)) return u.toString();
  const clean = new URL("https://www.dynadot.com/domain/search");
  const domain = u.searchParams.get("domain");
  const affiliate = u.searchParams.get("s");
  if (domain) clean.searchParams.set("domain", domain);
  if (affiliate) clean.searchParams.set("s", affiliate);
  return clean.toString();
}

function withTracking(url: string, domain: string) {
  const u = new URL(url);
  // Dynadot blocks the search page when extra tracking params are present.
  // Keep click attribution in our internal beacon, but send visitors to the
  // clean canonical search URL: domain + optional `s=` affiliate only.
  if (isDynadotSearchUrl(u)) return withoutDynadotBlockingParams(u.toString());
  u.searchParams.set("utm_source", "domainry");
  u.searchParams.set("utm_medium", "drops");
  u.searchParams.set("utm_campaign", domain);
  return u.toString();
}

// Build a registration URL for a given registrar. If an affiliate id is
// configured (per-registrar secret), use the affiliate deep link; otherwise
// fall back to the registrar's public search URL so the site still works.
export function buildRegisterUrl(
  domain: string,
  registrar: Registrar,
  affiliates: Partial<Record<Registrar, string | null | undefined>> = {},
) {
  let raw: string;
  switch (registrar) {
    case "godaddy": {
      const affId = affiliates.godaddy;
      const target = `https://www.godaddy.com/domainsearch/find?domainToCheck=${encodeURIComponent(domain)}`;
      raw = affId
        ? `https://www.anrdoezrs.net/click-${encodeURIComponent(affId)}-13480408?url=${encodeURIComponent(target)}`
        : target;
      break;
    }
    case "dynadot": {
      const affId = affiliates.dynadot;
      const target = `https://www.dynadot.com/domain/search?domain=${encodeURIComponent(domain)}`;
      // Dynadot's official affiliate referral on the search surface is the
      // single `s=` param. Stuffing the rsc* variants here (they belong on
      // other product surfaces) trips Dynadot's WAF and the page is blocked.
      raw = affId ? `${target}&s=${encodeURIComponent(affId)}` : target;
      break;
    }

    case "porkbun": {
      const affId = affiliates.porkbun;
      const target = `https://porkbun.com/checkout/search?q=${encodeURIComponent(domain)}`;
      raw = affId ? `${target}&ref=${encodeURIComponent(affId)}` : target;
      break;
    }
    case "sav": {
      const affId = affiliates.sav;
      const target = `https://www.sav.com/domain_search?q=${encodeURIComponent(domain)}`;
      raw = affId ? `${target}&ref=${encodeURIComponent(affId)}` : target;
      break;
    }
    case "namecheap":
    default: {
      const affId = affiliates.namecheap;
      const target = `https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(domain)}`;
      raw = affId
        ? `https://namecheap.pxf.io/c/${encodeURIComponent(affId)}?u=${encodeURIComponent(target)}`
        : target;
      break;
    }
  }
  return withTracking(raw, domain);
}

export type AffiliateMap = Partial<Record<Registrar, string | null>>;

const ENV_AFFILIATE_KEYS: Record<Registrar, string> = {
  namecheap: "NAMECHEAP_AFFILIATE_ID",
  godaddy: "GODADDY_AFFILIATE_ID",
  dynadot: "DYNADOT_AFFILIATE_ID",
  porkbun: "PORKBUN_AFFILIATE_ID",
  sav: "SAV_AFFILIATE_ID",
};

function envAffiliates(): AffiliateMap {
  return {
    namecheap: process.env.NAMECHEAP_AFFILIATE_ID || null,
    godaddy: process.env.GODADDY_AFFILIATE_ID || null,
    dynadot: process.env.DYNADOT_AFFILIATE_ID || null,
    porkbun: process.env.PORKBUN_AFFILIATE_ID || null,
    sav: process.env.SAV_AFFILIATE_ID || null,
  };
}

const AFFILIATE_SETTING_KEYS: Record<Registrar, string> = {
  namecheap: "affiliate_id_namecheap",
  godaddy: "affiliate_id_godaddy",
  dynadot: "affiliate_id_dynadot",
  porkbun: "affiliate_id_porkbun",
  sav: "affiliate_id_sav",
};

// Reads DB-managed affiliate IDs (admin-configured) and falls back to env
// vars for any registrar that has no override in platform_settings.
// Uses the service-role client so it works from public and admin flows alike.
export async function readAffiliates(): Promise<AffiliateMap> {
  const env = envAffiliates();
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("platform_settings")
      .select("key, value")
      .in("key", Object.values(AFFILIATE_SETTING_KEYS));
    const map = new Map((data ?? []).map((r) => [r.key, r.value]));
    const out: AffiliateMap = { ...env };
    for (const r of REGISTRARS) {
      const raw = map.get(AFFILIATE_SETTING_KEYS[r.id]);
      const val = typeof raw === "string" ? raw : raw == null ? null : String(raw);
      const trimmed = val?.trim() || null;
      if (trimmed) out[r.id] = trimmed;
    }
    return out;
  } catch {
    return env;
  }
}

function resolveUrl(
  row: {
    domain: string;
    registrar: Registrar;
    affiliate_override_url: string | null;
  },
  affiliates: AffiliateMap,
) {
  if (row.affiliate_override_url) return withTracking(row.affiliate_override_url, row.domain);
  return buildRegisterUrl(row.domain, row.registrar, affiliates);
}

export type AffiliateCheck = {
  ok: boolean;
  affiliateConfigured: boolean;
  affiliateDetected: boolean;
  usingOverride: boolean;
  missing: string[];
};

// Automatic audit of a generated register URL: verifies the affiliate marker
// (when an ID is configured) and the three UTM params are present. Called on
// every admin list fetch so newly created/updated rows are flagged instantly.
export function auditAffiliateUrl(
  row: {
    domain: string;
    registrar: Registrar;
    affiliate_override_url: string | null;
  },
  affiliates: AffiliateMap,
): AffiliateCheck {
  const affId = affiliates[row.registrar] ?? null;
  const url = resolveUrl(row, affiliates);
  const missing: string[] = [];
  let affiliateDetected = false;
  try {
    const u = new URL(url);
    if (affId) {
      const det = detectAffiliate(row.registrar, url, affId);
      affiliateDetected = det.detected;
      if (!det.detected) missing.push("affiliate");
    }
    const cleanDynadotSearch = row.registrar === "dynadot" && isDynadotSearchUrl(u);
    if (!cleanDynadotSearch && u.searchParams.get("utm_source") !== "domainry") missing.push("utm_source");
    if (!cleanDynadotSearch && u.searchParams.get("utm_medium") !== "drops") missing.push("utm_medium");
    if (!cleanDynadotSearch && u.searchParams.get("utm_campaign") !== row.domain) missing.push("utm_campaign");
  } catch {
    missing.push("invalid_url");
  }
  return {
    ok: missing.length === 0,
    affiliateConfigured: !!affId,
    affiliateDetected,
    usingOverride: !!row.affiliate_override_url,
    missing,
  };
}

export const listDroppedDomains = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z
      .object({
        tld: z.string().optional(),
        limit: z.number().min(1).max(5000).default(5000),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const vis = await readDropsVisibility(supabase);
    const takenCutoff = new Date(Date.now() - vis.taken_hide_hours * 3_600_000).toISOString();
    let q = supabase
      .from("dropped_domains")
      .select("id, domain, tld, length, score, is_dictionary_word, seen_at, source, registrar, affiliate_override_url, valuation_auction, valuation_marketplace, valuation_brokerage, valuation_updated_at, is_available, is_premium, premium_price_usd, taken_at, availability_checked_at, registered_at, registered_at_source, registered_at_fetched_at, style_override")
      .order("score", { ascending: false })
      .order("seen_at", { ascending: false })
      .limit(data.limit);
    if (data.tld) q = q.eq("tld", data.tld);
    // Hide taken/unavailable drops older than the admin-configured threshold.
    // Keep available (is_available = true/null) rows regardless of age.
    q = q.or(`is_available.is.null,is_available.eq.true,taken_at.gte.${takenCutoff}`);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const affiliates = await readAffiliates();
    const sourceMap = await latestValuationSources((rows ?? []).map((r) => r.domain));
    return {
      ribbon_hours: vis.ribbon_hours,
      taken_hide_hours: vis.taken_hide_hours,
      domains: (rows ?? []).map((r) => ({
        id: r.id,
        domain: r.domain,
        tld: r.tld,
        length: r.length,
        score: r.score,
        is_dictionary_word: r.is_dictionary_word,
        seen_at: r.seen_at,
        source: r.source,
        registrar: r.registrar as Registrar,
        valuation_auction: r.valuation_auction,
        valuation_marketplace: r.valuation_marketplace,
        valuation_brokerage: r.valuation_brokerage,
        valuation_updated_at: r.valuation_updated_at,
        valuation_source: sourceMap.get(r.domain) ?? null,
        is_available: r.is_available,
        is_premium: r.is_premium,
        premium_price_usd: r.premium_price_usd,
        taken_at: r.taken_at,
        availability_checked_at: r.availability_checked_at,
        registered_at: (r as { registered_at?: string | null }).registered_at ?? null,
        registered_at_source: (r as { registered_at_source?: string | null }).registered_at_source ?? null,
        registered_at_fetched_at: (r as { registered_at_fetched_at?: string | null }).registered_at_fetched_at ?? null,
        style_override: (r.style_override ?? null) as StyleOverridePayload | null,
        register_url: resolveUrl(
          {
            domain: r.domain,
            registrar: r.registrar as Registrar,
            affiliate_override_url: r.affiliate_override_url,
          },
          affiliates,
        ),
      })),
    };
  });

export const listDropHistory = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z.object({ domain: z.string().min(3).max(64), limit: z.number().min(1).max(50).default(20) }).parse(data),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: rows, error } = await supabase
      .from("dropped_domain_checks")
      .select("checked_at, is_available, is_premium, premium_price_usd, source")
      .eq("domain", data.domain)
      .order("checked_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    return { history: rows ?? [] };
  });

export const getDomainRdapDiagnostics = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z.object({ domain: z.string().min(3).max(64) }).parse(data),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: row, error } = await supabase
      .from("dropped_domains")
      .select("domain, availability_checked_at, registered_at, is_available, taken_at, rdap_last_status, rdap_last_error, rdap_last_attempt_at, registered_at_source, registered_at_fetched_at" as never)
      .eq("domain", data.domain)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { found: false as const };
    const r = row as unknown as {
      domain: string;
      availability_checked_at: string | null;
      registered_at: string | null;
      is_available: boolean | null;
      taken_at: string | null;
      rdap_last_status: string | null;
      rdap_last_error: string | null;
      rdap_last_attempt_at: string | null;
      registered_at_source: string | null;
      registered_at_fetched_at: string | null;
    };
    return {
      found: true as const,
      domain: r.domain,
      availability_checked_at: r.availability_checked_at,
      registered_at: r.registered_at,
      is_available: r.is_available,
      taken_at: r.taken_at,
      rdap_last_status: r.rdap_last_status,
      rdap_last_error: r.rdap_last_error,
      rdap_last_attempt_at: r.rdap_last_attempt_at,
      registered_at_source: r.registered_at_source,
      registered_at_fetched_at: r.registered_at_fetched_at,
    };
  });







// ---- Admin moderation ----

type AuthedCtx = { supabase: ReturnType<typeof publicClient>; userId: string };

async function ensureAdmin(context: AuthedCtx) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

export const listDroppedDomainsAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        status: z.enum(["pending", "approved", "rejected", "all"]).default("pending"),
        limit: z.number().min(1).max(500).default(200),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("dropped_domains")
      .select(
        "id, domain, tld, length, score, is_dictionary_word, seen_at, source, status, reviewed_at, registrar, affiliate_override_url, valuation_auction, valuation_marketplace, valuation_brokerage, valuation_updated_at, style_override, is_available, is_premium, premium_price_usd, taken_at, availability_checked_at, registered_at, registered_at_source, registered_at_fetched_at, rdap_last_status, rdap_last_error, rdap_last_attempt_at",
      )
      .order("score", { ascending: false })
      .order("seen_at", { ascending: false })
      .limit(data.limit);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const affiliates = await readAffiliates();
    const sourceMap = await latestValuationSources((rows ?? []).map((r) => r.domain));

    // Aggregate click / conversion stats per domain
    type ClickAgg = {
      clicks: number;
      conversions: number;
      revenue_cents: number;
      last_clicked_at: string | null;
      affiliate_confirmed: boolean;
      latest_affiliate_ref: string | null;
      latest_affiliate_ref_at: string | null;
    };
    const clickMap = new Map<string, ClickAgg>();
    const domainList = (rows ?? []).map((r) => r.domain);
    if (domainList.length > 0) {
      const { data: clickRows } = await supabaseAdmin
        .from("drop_clicks")
        .select("domain, converted, conversion_amount_cents, conversion_external_ref, converted_at, created_at")
        .in("domain", domainList)
        .order("created_at", { ascending: false })
        .limit(5000);
      for (const c of clickRows ?? []) {
        const key = c.domain;
        const agg = clickMap.get(key) ?? {
          clicks: 0,
          conversions: 0,
          revenue_cents: 0,
          last_clicked_at: null,
          affiliate_confirmed: false,
          latest_affiliate_ref: null,
          latest_affiliate_ref_at: null,
        };
        agg.clicks += 1;
        if (c.converted) {
          agg.conversions += 1;
          if (typeof c.conversion_amount_cents === "number") agg.revenue_cents += c.conversion_amount_cents;
          if (c.conversion_external_ref) {
            agg.affiliate_confirmed = true;
            const stamp = c.converted_at ?? c.created_at ?? null;
            if (!agg.latest_affiliate_ref_at || (stamp && stamp > agg.latest_affiliate_ref_at)) {
              agg.latest_affiliate_ref = c.conversion_external_ref;
              agg.latest_affiliate_ref_at = stamp;
            }
          }
        }
        if (!agg.last_clicked_at || (c.created_at && c.created_at > agg.last_clicked_at)) {
          agg.last_clicked_at = c.created_at;
        }
        clickMap.set(key, agg);
      }
    }

    return {
      domains: (rows ?? []).map((r) => {
        const registrar = r.registrar as Registrar;
        const row = { domain: r.domain, registrar, affiliate_override_url: r.affiliate_override_url };
        const agg = clickMap.get(r.domain);
        return {
          ...r,
          valuation_source: sourceMap.get(r.domain) ?? null,
          registrar,
          style_override: (r.style_override ?? null) as StyleOverridePayload | null,
          register_url: resolveUrl(row, affiliates),
          affiliate_check: auditAffiliateUrl(row, affiliates),
          click_count: agg?.clicks ?? 0,
          conversion_count: agg?.conversions ?? 0,
          conversion_revenue_cents: agg?.revenue_cents ?? 0,
          last_clicked_at: agg?.last_clicked_at ?? null,
          affiliate_confirmed: agg?.affiliate_confirmed ?? false,
          latest_affiliate_ref: agg?.latest_affiliate_ref ?? null,
          latest_affiliate_ref_at: agg?.latest_affiliate_ref_at ?? null,
        };
      }),
    };
  });


// Small summary used by the /admin/drops dashboard header:
//   • "Flagged for missing postbacks per day": distinct domains that had an
//     internal conversion recorded on that day but no matching affiliate
//     postback (converted = true, conversion_external_ref IS NULL).
//   • "Total conversions recovered": all-time count of conversions that DO
//     carry an affiliate postback ref — i.e. previously-unattributed clicks
//     that we later matched.
export const getDropsPostbackSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(60).default(14),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const sinceIso = new Date(Date.now() - data.days * 24 * 60 * 60 * 1000).toISOString();

    // Recent converted clicks in window, for the per-day "missing postback" chart.
    const { data: recent, error: recentErr } = await supabaseAdmin
      .from("drop_clicks")
      .select("domain, converted, conversion_external_ref, converted_at, created_at")
      .eq("converted", true)
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(10_000);
    if (recentErr) throw new Error(recentErr.message);

    // Group by YYYY-MM-DD (UTC) of converted_at||created_at, counting DISTINCT
    // domains that have at least one conversion missing an affiliate ref that day.
    const perDayDomains = new Map<string, Set<string>>();
    for (const c of recent ?? []) {
      if (c.conversion_external_ref) continue; // this one has a postback ref
      const stamp = c.converted_at ?? c.created_at;
      if (!stamp) continue;
      const day = stamp.slice(0, 10);
      let set = perDayDomains.get(day);
      if (!set) {
        set = new Set<string>();
        perDayDomains.set(day, set);
      }
      set.add(c.domain);
    }

    // Fill in zero-count days so the chart / list is continuous.
    const perDay: { date: string; missing: number }[] = [];
    for (let i = data.days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      perDay.push({ date: key, missing: perDayDomains.get(key)?.size ?? 0 });
    }

    // Total conversions recovered (all-time): converted=true AND affiliate ref present.
    const { count: recovered, error: recoveredErr } = await supabaseAdmin
      .from("drop_clicks")
      .select("id", { count: "exact", head: true })
      .eq("converted", true)
      .not("conversion_external_ref", "is", null);
    if (recoveredErr) throw new Error(recoveredErr.message);

    // Also compute an all-time count of "still missing" (converted, no ref) so
    // admins can see the outstanding backlog next to what has been recovered.
    const { count: outstanding, error: outstandingErr } = await supabaseAdmin
      .from("drop_clicks")
      .select("id", { count: "exact", head: true })
      .eq("converted", true)
      .is("conversion_external_ref", null);
    if (outstandingErr) throw new Error(outstandingErr.message);

    const totalMissingInWindow = perDay.reduce((s, d) => s + d.missing, 0);

    // Per-status category breakdown across ALL drop_clicks (all time):
    //   • postback_received: converted + external ref
    //   • no_postback_yet:   converted + no external ref
    //   • click_recorded:    not converted
    // Also sum conversion_amount_cents per revenue-bearing category.
    const { data: statusRows, error: statusErr } = await supabaseAdmin
      .from("drop_clicks")
      .select("converted, conversion_external_ref, conversion_amount_cents, conversion_currency")
      .limit(100_000);
    if (statusErr) throw new Error(statusErr.message);

    const status = {
      postback_received: { count: 0, revenue_cents: 0 },
      no_postback_yet: { count: 0, revenue_cents: 0 },
      click_recorded: { count: 0, revenue_cents: 0 },
    };
    for (const r of statusRows ?? []) {
      const cents = r.conversion_amount_cents ?? 0;
      if (r.converted && r.conversion_external_ref) {
        status.postback_received.count += 1;
        status.postback_received.revenue_cents += cents;
      } else if (r.converted) {
        status.no_postback_yet.count += 1;
        status.no_postback_yet.revenue_cents += cents;
      } else {
        status.click_recorded.count += 1;
      }
    }

    return {
      window_days: data.days,
      per_day: perDay,
      total_missing_in_window: totalMissingInWindow,
      total_recovered_all_time: recovered ?? 0,
      total_outstanding_all_time: outstanding ?? 0,
      status_breakdown: status,
    };
  });


export const setDroppedDomainStyleOverride = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        style_override: styleOverrideSchema.nullable(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { writeAudit } = await import("@/lib/audit.server");
    // Strip empty/undefined so we don't persist noise; null clears the override entirely.
    let payload: StyleOverridePayload | null = data.style_override;
    if (payload) {
      const cleaned: StyleOverridePayload = {};
      for (const k of ["icon", "font", "hue", "saturation", "monogram"] as const) {
        const v = payload[k];
        if (v === undefined || v === null || v === "") continue;
        (cleaned as Record<string, unknown>)[k] = v;
      }
      payload = Object.keys(cleaned).length ? cleaned : null;
    }
    const { data: prev } = await context.supabase
      .from("dropped_domains")
      .select("id, domain, style_override")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await context.supabase
      .from("dropped_domains")
      .update({ style_override: payload as never })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await writeAudit({
      category: "content",
      action: "drop.style.set",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: data.id,
      details: {
        domain: prev?.domain ?? null,
        before: (prev?.style_override ?? null) as StyleOverridePayload | null,
        after: payload,
      },
    });
    return { ok: true };
  });


// Bulk apply/clear style overrides across many dropped domains.
// mode = "merge"  → merge the provided fields into each row's existing override
// mode = "replace" → replace each row's override with the provided fields (cleaned)
// mode = "clear"  → wipe overrides on all rows (patch is ignored)
export const bulkSetDroppedDomainStyleOverride = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
        mode: z.enum(["merge", "replace", "clear"]),
        patch: styleOverrideSchema.optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { writeAudit } = await import("@/lib/audit.server");

    const cleanPatch = (p: StyleOverridePayload | undefined) => {
      const out: StyleOverridePayload = {};
      if (!p) return out;
      for (const k of ["icon", "font", "hue", "saturation", "monogram"] as const) {
        const v = p[k];
        if (v === undefined || v === null || v === "") continue;
        (out as Record<string, unknown>)[k] = v;
      }
      return out;
    };

    // Snapshot BEFORE state for every affected row so we can undo per-id.
    const { data: prevRows } = await context.supabase
      .from("dropped_domains")
      .select("id, domain, style_override")
      .in("id", data.ids);
    const beforeMap: Record<string, StyleOverridePayload | null> = {};
    const domainMap: Record<string, string> = {};
    for (const r of prevRows ?? []) {
      beforeMap[r.id] = (r.style_override ?? null) as StyleOverridePayload | null;
      domainMap[r.id] = r.domain;
    }

    const writeBulkAudit = async (mode: string, after: unknown) => {
      await writeAudit({
        category: "content",
        action: "drop.style.bulk",
        actor_id: context.userId,
        target_type: "dropped_domain",
        details: { mode, ids: data.ids, domains: domainMap, before: beforeMap, after },
      });
    };

    type RowResult = {
      id: string;
      domain: string;
      status: "applied" | "cleared" | "unchanged" | "not_found" | "failed";
      reason?: string;
    };
    const results: RowResult[] = [];

    const patch = data.mode === "clear" ? {} : cleanPatch(data.patch);
    if (data.mode !== "clear" && Object.keys(patch).length === 0) {
      throw new Error("Provide at least one field to apply, or use clear mode.");
    }

    const sameOverride = (
      a: StyleOverridePayload | null,
      b: StyleOverridePayload | null,
    ) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

    for (const id of data.ids) {
      const domain = domainMap[id];
      if (!domain) {
        results.push({ id, domain: id, status: "not_found", reason: "Row not found or not visible" });
        continue;
      }
      const existing = (beforeMap[id] ?? null) as StyleOverridePayload | null;
      let nextOverride: StyleOverridePayload | null;
      if (data.mode === "clear") {
        nextOverride = null;
      } else if (data.mode === "replace") {
        nextOverride = patch;
      } else {
        const merged = cleanPatch({ ...(existing ?? {}), ...patch });
        nextOverride = Object.keys(merged).length ? merged : null;
      }

      if (sameOverride(existing, nextOverride)) {
        results.push({ id, domain, status: "unchanged", reason: "No effective change" });
        continue;
      }

      const { error } = await context.supabase
        .from("dropped_domains")
        .update({ style_override: nextOverride as never })
        .eq("id", id);
      if (error) {
        results.push({ id, domain, status: "failed", reason: error.message });
        continue;
      }
      results.push({
        id,
        domain,
        status: data.mode === "clear" ? "cleared" : "applied",
      });
    }

    const counts = {
      applied: results.filter((r) => r.status === "applied").length,
      cleared: results.filter((r) => r.status === "cleared").length,
      unchanged: results.filter((r) => r.status === "unchanged").length,
      not_found: results.filter((r) => r.status === "not_found").length,
      failed: results.filter((r) => r.status === "failed").length,
    };
    const updated = counts.applied + counts.cleared;

    await writeBulkAudit(data.mode, data.mode === "clear" ? null : patch);
    return { ok: true, updated, counts, results };
  });





export const setDroppedDomainStatus = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
        status: z.enum(["pending", "approved", "rejected"]),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { error } = await context.supabase
      .from("dropped_domains")
      .update({
        status: data.status,
        reviewed_at: new Date().toISOString(),
        reviewed_by: context.userId,
      })
      .in("id", data.ids);
    if (error) throw new Error(error.message);

    // Auto-warm RDAP cache for newly-approved drops so recent domains stay hot.
    // Fire-and-forget: never block the admin response on RDAP.
    if (data.status === "approved") {
      try {
        const { data: rows } = await context.supabase
          .from("dropped_domains")
          .select("domain")
          .in("id", data.ids)
          .limit(50);
        const domains = ((rows ?? []) as Array<{ domain: string }>)
          .map((r) => r.domain)
          .filter(Boolean);
        if (domains.length > 0) {
          void import("@/lib/dropped-domains.server").then(({ warmRdapLookupCache }) =>
            warmRdapLookupCache(domains).catch((e) =>
              console.warn("[auto-warm] approved drops failed", e),
            ),
          );
        }
      } catch (e) {
        console.warn("[auto-warm] approved drops resolve failed", e);
      }
    }

    return { ok: true, count: data.ids.length };
  });

export const setDroppedDomainRegistrar = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        registrar: z.enum(["namecheap", "godaddy", "dynadot", "porkbun", "sav"]),
        affiliate_override_url: z.string().url().max(2048).nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const patch: Database["public"]["Tables"]["dropped_domains"]["Update"] = {
      registrar: data.registrar,
    };
    if (data.affiliate_override_url !== undefined) {
      patch.affiliate_override_url = data.affiliate_override_url;
    }
    const { error } = await context.supabase
      .from("dropped_domains")
      .update(patch)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Bulk edit affiliate/registrar settings on many drops at once.
// - `registrar`: when set, updates the registrar for every selected row.
// - `affiliate_mode`:
//     "template" — build affiliate_override_url from `template` (may contain
//                  the token {domain}; if absent, {domain} is appended as a
//                  query param). URL validated per row.
//     "clear"    — set affiliate_override_url to null.
//     omitted    — leave affiliate_override_url as-is.
export const bulkSetDroppedDomainAffiliate = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
        registrar: z.enum(["namecheap", "godaddy", "dynadot", "porkbun", "sav"]).optional(),
        affiliate_mode: z.enum(["template", "clear"]).optional(),
        template: z.string().min(1).max(2048).optional(),
      })
      .refine(
        (v) =>
          v.registrar !== undefined ||
          v.affiliate_mode === "clear" ||
          (v.affiliate_mode === "template" && !!v.template),
        { message: "Nothing to change" },
      )
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);

    // Bulk registrar-only update: one query.
    if (data.registrar && !data.affiliate_mode) {
      const { error } = await context.supabase
        .from("dropped_domains")
        .update({ registrar: data.registrar })
        .in("id", data.ids);
      if (error) throw new Error(error.message);
      return { ok: true, updated: data.ids.length, failed: 0, errors: [] as string[] };
    }

    // Bulk clear affiliate overrides (optionally with registrar too).
    if (data.affiliate_mode === "clear") {
      const patch: Database["public"]["Tables"]["dropped_domains"]["Update"] = {
        affiliate_override_url: null,
      };
      if (data.registrar) patch.registrar = data.registrar;
      const { error } = await context.supabase
        .from("dropped_domains")
        .update(patch)
        .in("id", data.ids);
      if (error) throw new Error(error.message);
      return { ok: true, updated: data.ids.length, failed: 0, errors: [] as string[] };
    }

    // Template mode — needs per-row domain substitution.
    const { data: rows, error: readErr } = await context.supabase
      .from("dropped_domains")
      .select("id, domain")
      .in("id", data.ids);
    if (readErr) throw new Error(readErr.message);
    const list = rows ?? [];
    const template = data.template!;
    const hasToken = template.includes("{domain}");

    let updated = 0;
    let failed = 0;
    const errors: string[] = [];

    await Promise.all(
      list.map(async (r) => {
        let raw = hasToken
          ? template.replace(/\{domain\}/g, encodeURIComponent(r.domain))
          : template;
        if (!hasToken) {
          try {
            const u = new URL(raw);
            u.searchParams.set("domain", r.domain);
            raw = u.toString();
          } catch {
            failed += 1;
            errors.push(`${r.domain}: invalid template URL`);
            return;
          }
        } else {
          try {
            // Validate the URL is well-formed after substitution.
            new URL(raw);
          } catch {
            failed += 1;
            errors.push(`${r.domain}: invalid URL after substitution`);
            return;
          }
        }
        if (raw.length > 2048) {
          failed += 1;
          errors.push(`${r.domain}: URL exceeds 2048 chars`);
          return;
        }
        const patch: Database["public"]["Tables"]["dropped_domains"]["Update"] = {
          affiliate_override_url: raw,
        };
        if (data.registrar) patch.registrar = data.registrar;
        const { error } = await context.supabase
          .from("dropped_domains")
          .update(patch)
          .eq("id", r.id);
        if (error) {
          failed += 1;
          errors.push(`${r.domain}: ${error.message}`);
        } else {
          updated += 1;
        }
      }),
    );

    return { ok: failed === 0, updated, failed, errors };
  });

// Fetch domain valuation estimates from HumbleWorth's public API and store
// them on each row. Admin-only. Batches up to 50 domains per HTTP call.
export const refreshValuations = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);

    const { data: rows, error } = await context.supabase
      .from("dropped_domains")
      .select("id, domain")
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    const list = rows ?? [];
    if (list.length === 0) return { updated: 0 };

    const byDomain = new Map(list.map((r) => [r.domain.toLowerCase(), r.id]));
    const domains = [...byDomain.keys()];
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let updated = 0;
    let fallback = false;
    let warning: string | null = null;
    // HumbleWorth accepts a batch; keep chunks reasonable.
    const CHUNK = 50;
    for (let i = 0; i < domains.length; i += CHUNK) {
      const batch = domains.slice(i, i + CHUNK);
      const result = await fetchAndStoreValuations(supabaseAdmin, batch, byDomain);
      updated += result.updated;
      fallback = fallback || result.fallback;
      warning = warning ?? result.error;
    }
    return { updated, fallback, warning };
  });

// Public: list stored valuation snapshots for a domain (from history table).
export const listValuationHistory = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z.object({ domain: z.string().min(3).max(253).toLowerCase(), limit: z.number().int().min(1).max(50).default(20) }).parse(data),
  )
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { data: rows, error } = await sb
      .from("domain_valuation_history")
      .select("valuation_auction, valuation_marketplace, valuation_brokerage, source, recorded_at")
      .eq("domain", data.domain)
      .order("recorded_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    return { history: rows ?? [] };
  });

// Public "Get valuation" — visitors can request a fresh Humbleworth fetch for a
// small set of domains they can currently see. Rate-limited per rough IP bucket.
export const requestValuations = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).min(1).max(30) }).parse(data),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Loose rate limit: 6 public valuation batches per hour globally (shared bucket).
    const { data: allowed } = await supabaseAdmin.rpc("check_rate_limit", {
      p_identifier: "global",
      p_action: "public_get_valuation",
      p_max_count: 6,
      p_window_seconds: 3600,
    });
    if (allowed === false) {
      throw new Error("Valuation service is warming up — please try again in a few minutes.");
    }

    const { data: rows, error } = await supabaseAdmin
      .from("dropped_domains")
      .select("id, domain")
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    const list = rows ?? [];
    if (list.length === 0) return { updated: 0, error: null as string | null };

    const byDomain = new Map(list.map((r) => [r.domain.toLowerCase(), r.id]));
    const domains = [...byDomain.keys()];
    let updated = 0;

    const result = await fetchAndStoreValuations(supabaseAdmin, domains, byDomain);
    return { updated: result.updated, error: result.error, fallback: result.fallback };
  });

// Publish a computed identity for a domain by name. Looks up the
// dropped_domains row (if any) and writes style_override with the icon,
// font, hue, saturation, and monogram from the preview. Returns
// { matched: false } if the domain isn't on the drops list, so the UI
// can prompt the admin to add it first.
export const publishDomainIdentity = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        domain: z.string().min(3).max(253).toLowerCase(),
        style_override: styleOverrideSchema,
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { writeAudit } = await import("@/lib/audit.server");

    const { data: row, error: lookupErr } = await context.supabase
      .from("dropped_domains")
      .select("id, domain, style_override")
      .eq("domain", data.domain)
      .maybeSingle();
    if (lookupErr) throw new Error(lookupErr.message);
    if (!row) return { matched: false as const };

    const cleaned: StyleOverridePayload = {};
    for (const k of ["icon", "font", "hue", "saturation", "monogram"] as const) {
      const v = data.style_override[k];
      if (v === undefined || v === null || v === "") continue;
      (cleaned as Record<string, unknown>)[k] = v;
    }
    const payload = Object.keys(cleaned).length ? cleaned : null;

    const { error } = await context.supabase
      .from("dropped_domains")
      .update({ style_override: payload as never })
      .eq("id", row.id);
    if (error) throw new Error(error.message);

    await writeAudit({
      category: "content",
      action: "drop.style.set",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: row.id,
      details: {
        domain: row.domain,
        before: (row.style_override ?? null) as StyleOverridePayload | null,
        after: payload,
        source: "identity-preview.publish",
      },
    });
    return { matched: true as const, id: row.id };
  });

// ---- Admin: affiliate link preview / verification ----
// Given a sample domain, return the URL we generate for every registrar,
// alongside per-URL detection of the affiliate marker and UTM params so an
// admin can eyeball that referral parameters are actually present.

type AffiliateProbe = {
  registrar: Registrar;
  label: string;
  url: string;
  affiliateConfigured: boolean;
  affiliateIdMasked: string | null;
  affiliateDetected: boolean;
  affiliateMarker: string;
  utmDetected: { source: boolean; medium: boolean; campaign: boolean };
};

function maskId(id: string | null): string | null {
  if (!id) return null;
  if (id.length <= 4) return "•".repeat(id.length);
  return `${id.slice(0, 2)}${"•".repeat(Math.max(id.length - 4, 2))}${id.slice(-2)}`;
}

export function detectAffiliate(registrar: Registrar, url: string, affId: string | null) {
  if (!affId) return { detected: false, marker: "(no affiliate id configured)" };
  const u = new URL(url);
  switch (registrar) {
    case "namecheap": {
      const ok = u.hostname === "namecheap.pxf.io" && u.pathname.includes(`/c/${affId}`);
      return { detected: ok, marker: `namecheap.pxf.io/c/${affId}` };
    }
    case "godaddy": {
      const ok = u.hostname === "www.anrdoezrs.net" && u.pathname.includes(`click-${affId}-`);
      return { detected: ok, marker: `anrdoezrs.net/click-${affId}-…` };
    }
    case "dynadot": {
      const ok = u.hostname === "www.dynadot.com" && u.searchParams.get("s") === affId;
      return { detected: ok, marker: `?s=${affId}` };
    }

    case "porkbun":
      return { detected: u.searchParams.get("ref") === affId, marker: `?ref=${affId}` };
    case "sav":
      return {
        detected: u.hostname === "www.sav.com" && u.pathname === "/domain_search" && u.searchParams.get("ref") === affId,
        marker: `sav.com/domain_search?ref=${affId}`,
      };
  }
}

export const previewRegistrarLinks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9-]+\.[a-z]{2,24}$/i, "Enter a valid domain like example.com")
          .default("example.com"),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const affiliates = await readAffiliates();
    const probes: AffiliateProbe[] = REGISTRARS.map(({ id, label }) => {
      const affId = affiliates[id] ?? null;
      const url = buildRegisterUrl(data.domain, id, affiliates);
      const u = new URL(url);
      const det = detectAffiliate(id, url, affId);
      const cleanDynadotSearch = id === "dynadot" && isDynadotSearchUrl(u);
      return {
        registrar: id,
        label,
        url,
        affiliateConfigured: !!affId,
        affiliateIdMasked: maskId(affId),
        affiliateDetected: det.detected,
        affiliateMarker: det.marker,
        utmDetected: {
          source: cleanDynadotSearch || u.searchParams.get("utm_source") === "domainry",
          medium: cleanDynadotSearch || u.searchParams.get("utm_medium") === "drops",
          campaign: cleanDynadotSearch || u.searchParams.get("utm_campaign") === data.domain,
        },
      };
    });
    return { domain: data.domain, probes };
  });

// ---- Admin: manage affiliate IDs (persisted in platform_settings) ----

const affiliateIdSchema = z
  .string()
  .trim()
  .max(128)
  .regex(/^[A-Za-z0-9._~-]*$/, "Only letters, numbers, dot, underscore, tilde, and hyphen are allowed");

const updateAffiliatesInput = z.object({
  namecheap: affiliateIdSchema.optional().default(""),
  godaddy: affiliateIdSchema.optional().default(""),
  dynadot: affiliateIdSchema.optional().default(""),
  porkbun: affiliateIdSchema.optional().default(""),
  sav: affiliateIdSchema.optional().default(""),
});

export type AffiliateIdEntry = {
  registrar: Registrar;
  label: string;
  settingKey: string;
  envKey: string;
  dbValue: string | null;
  envValue: string | null;
  effective: string | null;
  source: "database" | "environment" | "none";
  maskedEffective: string | null;
  sampleUrl: string;
  sampleDetected: boolean;
  sampleMarker: string;
};

export const getAffiliateIds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ entries: AffiliateIdEntry[] }> => {
    await ensureAdmin(context as never);
    const env = envAffiliates();
    const { data } = await context.supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", Object.values(AFFILIATE_SETTING_KEYS));
    const map = new Map((data ?? []).map((r) => [r.key, r.value]));
    const entries: AffiliateIdEntry[] = REGISTRARS.map(({ id, label }) => {
      const raw = map.get(AFFILIATE_SETTING_KEYS[id]);
      const dbValue = typeof raw === "string" ? raw.trim() || null : raw == null ? null : String(raw).trim() || null;
      const envValue = env[id] ?? null;
      const effective = dbValue ?? envValue ?? null;
      const source: AffiliateIdEntry["source"] = dbValue ? "database" : envValue ? "environment" : "none";
      const sampleUrl = buildRegisterUrl("example.com", id, { [id]: effective } as AffiliateMap);
      const det = detectAffiliate(id, sampleUrl, effective);
      return {
        registrar: id,
        label,
        settingKey: AFFILIATE_SETTING_KEYS[id],
        envKey: ENV_AFFILIATE_KEYS[id],
        dbValue,
        envValue,
        effective,
        source,
        maskedEffective: maskId(effective),
        sampleUrl,
        sampleDetected: !!effective && det.detected,
        sampleMarker: det.marker,
      };
    });
    return { entries };
  });

export const updateAffiliateIds = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => updateAffiliatesInput.parse(d))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const now = new Date().toISOString();
    const rows = REGISTRARS.map(({ id }) => ({
      key: AFFILIATE_SETTING_KEYS[id],
      value: (data[id] ?? "").trim(),
      updated_by: context.userId,
      updated_at: now,
    }));
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(rows, { onConflict: "key" });
    if (error) throw new Error(error.message);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "security",
      action: "affiliate_ids.update",
      actor_id: context.userId,
      target_type: "platform_settings",
      details: {
        registrars: rows.map((r) => ({ key: r.key, hasValue: !!r.value, length: r.value.length })),
      },
    });
    return { ok: true };
  });

// ---- Admin: default registrar assigned to newly imported drops ----
export const getDefaultRegistrar = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ registrar: Registrar }> => {
    await ensureAdmin(context as never);
    const { data } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", "default_registrar")
      .maybeSingle();
    const raw = (data as { value?: unknown } | null)?.value;
    const v = typeof raw === "string" ? raw : (raw as { registrar?: string } | null)?.registrar;
    const valid = REGISTRARS.some((r) => r.id === v);
    return { registrar: valid ? (v as Registrar) : "namecheap" };
  });

export const setDefaultRegistrar = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ registrar: z.enum(["namecheap", "godaddy", "dynadot", "porkbun", "sav"]) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(
        {
          key: "default_registrar",
          value: data.registrar,
          updated_by: context.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "security",
      action: "default_registrar.update",
      actor_id: context.userId,
      target_type: "platform_settings",
      details: { registrar: data.registrar },
    });
    return { ok: true, registrar: data.registrar };
  });


export const refreshDroppedDomainsAvailability = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({ limit: z.number().min(1).max(200).default(200) })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { checkAvailability } = await import("@/lib/dropped-domains.server");
    // staleMinutes: 0 = ignore TTL, re-check every row up to `limit`.
    const result = await checkAvailability({ limit: data.limit, staleMinutes: 0 });
    return result;
  });

export type RetryFailedAgesTldBreakdown = {
  tld: string;
  attempts: number;
  ok: number;
  fail: number;
  redirects: number;
  statuses: Record<string, number>;
  endpoints: Record<string, number>;
  sampleErrors: string[];
};

export type RetryFailedAgesDomain = {
  id: string;
  domain: string;
  outcome: "updated" | "still_missing";
  registered_at: string | null;
  status: string | null;
  error: string | null;
  attempted_at: string | null;
};

export type RetryFailedAgesResult = {
  checked: number;
  taken: number;
  premium: number;
  skipped: number;
  cached: number;
  deferred: number;
  attempted: number;
  updated: number;
  stillMissing: number;
  topErrors: Array<{ reason: string; count: number }>;
  tldBreakdown: RetryFailedAgesTldBreakdown[];
  domains: RetryFailedAgesDomain[];
};

export const retryFailedRegisteredAt = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({ limit: z.number().min(1).max(200).default(200) })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<RetryFailedAgesResult> => {
    await ensureAdmin(context as never);
    const rdapMod = await import("@/lib/dropped-domains.server");
    const { checkAvailability, snapshotRdapTldStats, diffRdapTldStats } = rdapMod;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Pre-select the target IDs so we can measure per-domain outcomes after
    // the run (updated vs still missing, plus top error reasons).
    const { data: preRows, error: preErr } = await supabaseAdmin
      .from("dropped_domains")
      .select("id")
      .eq("status", "approved")
      .is("registered_at", null)
      .order("rdap_last_attempt_at", { ascending: true, nullsFirst: true })
      .limit(data.limit);
    if (preErr) throw new Error(preErr.message);
    const ids = (preRows ?? []).map((r) => r.id as string);

    if (ids.length === 0) {
      return {
        checked: 0, taken: 0, premium: 0, skipped: 0, cached: 0, deferred: 0,
        attempted: 0, updated: 0, stillMissing: 0, topErrors: [], tldBreakdown: [], domains: [],
      };
    }

    const statsBefore = snapshotRdapTldStats();
    const result = await checkAvailability({
      ids,
      limit: ids.length,
      staleMinutes: 0,
      registeredAtTtlHours: 0,
      respectFailureCooldown: false,
    });
    const tldBreakdown: RetryFailedAgesTldBreakdown[] = diffRdapTldStats(statsBefore, snapshotRdapTldStats())
      .slice(0, 20)
      .map((s) => ({
        tld: s.tld,
        attempts: s.attempts,
        ok: s.ok,
        fail: s.fail,
        redirects: s.redirects,
        statuses: s.statuses,
        endpoints: s.endpoints,
        sampleErrors: s.sampleErrors,
      }));

    // Re-read the same rows to bucket outcomes.
    const { data: postRows, error: postErr } = await supabaseAdmin
      .from("dropped_domains")
      .select("id, domain, registered_at, rdap_last_status, rdap_last_error, rdap_last_attempt_at")
      .in("id", ids);
    if (postErr) throw new Error(postErr.message);

    let updated = 0;
    let stillMissing = 0;
    const errorCounts = new Map<string, number>();
    const domains: RetryFailedAgesDomain[] = [];
    for (const row of postRows ?? []) {
      const r = row as {
        id: string;
        domain: string;
        registered_at?: string | null;
        rdap_last_status?: string | null;
        rdap_last_error?: string | null;
        rdap_last_attempt_at?: string | null;
      };
      if (r.registered_at) {
        updated += 1;
        domains.push({
          id: r.id, domain: r.domain, outcome: "updated",
          registered_at: r.registered_at, status: r.rdap_last_status ?? null,
          error: null, attempted_at: r.rdap_last_attempt_at ?? null,
        });
        continue;
      }
      stillMissing += 1;
      const status = r.rdap_last_status ?? null;
      const err = r.rdap_last_error ?? null;
      let reason: string;
      if (err && err.trim().length > 0) reason = err.trim().slice(0, 120);
      else if (status === "404") reason = "Not registered (RDAP 404)";
      else if (status === "429") reason = "Rate limited (429)";
      else if (status === "timeout") reason = "Timeout";
      else if (status === "error") reason = "Network error";
      else if (status && /^5\d\d$/.test(status)) reason = `Upstream ${status}`;
      else if (status && /^4\d\d$/.test(status)) reason = `Client ${status}`;
      else if (status) reason = `Status ${status}`;
      else reason = "No registration field in RDAP";
      errorCounts.set(reason, (errorCounts.get(reason) ?? 0) + 1);
      domains.push({
        id: r.id, domain: r.domain, outcome: "still_missing",
        registered_at: null, status, error: reason,
        attempted_at: r.rdap_last_attempt_at ?? null,
      });
    }
    // Sort: updated first, then still_missing alphabetically by domain.
    domains.sort((a, b) => {
      if (a.outcome !== b.outcome) return a.outcome === "updated" ? -1 : 1;
      return a.domain.localeCompare(b.domain);
    });
    const topErrors = Array.from(errorCounts.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      ...result,
      attempted: ids.length,
      updated,
      stillMissing,
      topErrors,
      tldBreakdown,
      domains,
    };
  });

export type RdapFailureRow = {
  id: string;
  domain: string;
  rdap_last_status: string | null;
  rdap_last_error: string | null;
  rdap_last_attempt_at: string | null;
  registered_at: string | null;
  availability_checked_at: string | null;
};

// List approved domains whose latest RDAP attempt failed (429, 5xx, network
// error, or an explicit rdap_last_error). Missing registration date alone
// isn't a failure — a 404 legitimately means "unregistered".
export const listRdapFailures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ limit: z.number().min(1).max(500).default(200) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("dropped_domains")
      .select("id, domain, rdap_last_status, rdap_last_error, rdap_last_attempt_at, registered_at, availability_checked_at")
      .eq("status", "approved")
      .or("rdap_last_status.eq.429,rdap_last_status.like.5%,rdap_last_status.eq.error,rdap_last_status.eq.timeout,rdap_last_error.not.is.null")
      .order("rdap_last_attempt_at", { ascending: false, nullsFirst: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    return { rows: (rows ?? []) as RdapFailureRow[] };
  });

// Manually re-run RDAP for a specific set of IDs (bypasses TTL).
export const retryRdapForIds = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { checkAvailability } = await import("@/lib/dropped-domains.server");
    const result = await checkAvailability({
      ids: data.ids,
      limit: data.ids.length,
      staleMinutes: 0,
      registeredAtTtlHours: 0,
      respectFailureCooldown: false,
    });
    return result;
  });

// Snapshot of the in-memory RDAP circuit breaker (per worker). Powers the
// admin UI's countdown/retry-after view for open endpoints.
export type RdapBreakerRow = {
  key: string;
  state: "closed" | "open" | "half-open";
  consecutiveFailures: number;
  openedAt: string | null;
  unhealthyUntil: string | null;
  retryInMs: number;
  nextRetryAt: string | null;
  lastError: string | null;
  lastStatus: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  totalFailures: number;
  totalSuccesses: number;
  lastTripReason:
    | "http_5xx"
    | "http_429"
    | "http_4xx"
    | "timeout"
    | "network"
    | "parse_error"
    | "probe_failed"
    | "unknown"
    | null;
  lastTripAt: string | null;
  retryAfterAppliedMs: number | null;
  tripCount: number;
};


export const listRdapEndpointHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { getRdapEndpointHealthSnapshot } = await import("@/lib/dropped-domains.server");
    return { rows: getRdapEndpointHealthSnapshot() as RdapBreakerRow[], serverNow: new Date().toISOString() };
  });

export const resetRdapEndpointHealth = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ key: z.string().min(1).max(200).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { resetRdapEndpointBreaker } = await import("@/lib/dropped-domains.server");
    resetRdapEndpointBreaker(data.key);
    return { ok: true };
  });

export type RdapLookupCacheEntry = {
  domain: string;
  expiresAt: string;
  ttlRemainingSeconds: number;
  expired: boolean;
};

export type RdapLookupCacheStats = {
  size: number;
  live: number;
  hits: number;
  misses: number;
  hitRate: number | null;
  defaultTtlSeconds: number;
  entries: RdapLookupCacheEntry[];
};


export const getRdapLookupCache = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { getRdapLookupCacheStats } = await import("@/lib/dropped-domains.server");
    return {
      stats: getRdapLookupCacheStats() as RdapLookupCacheStats,
      serverNow: new Date().toISOString(),
    };
  });

export type WarmRdapCacheResult = {
  domain: string;
  cached: boolean;
  fromCache: boolean;
  registered: boolean | null;
  status: string | null;
  error?: string | null;
};

export const warmRdapLookupCacheFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        domains: z.array(z.string().min(1).max(253)).max(50).optional(),
        recent: z.number().int().min(1).max(50).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { warmRdapLookupCache, fetchRecentDomainsForWarmup } = await import(
      "@/lib/dropped-domains.server"
    );
    let targets: string[] = data.domains ?? [];
    if ((!targets || targets.length === 0) && data.recent) {
      targets = await fetchRecentDomainsForWarmup(data.recent);
    }
    if (targets.length === 0) {
      return {
        ok: false as const,
        requested: 0,
        results: [] as WarmRdapCacheResult[],
        skipped: [] as string[],
        error: "No domains to warm",
      };
    }
    const out = await warmRdapLookupCache(targets);
    return {
      ok: true as const,
      requested: out.requested,
      results: out.results as WarmRdapCacheResult[],
      skipped: out.skipped,
    };
  });


export const clearRdapLookupCacheFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ domain: z.string().min(1).max(253).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { clearRdapLookupCache } = await import("@/lib/dropped-domains.server");
    const removed = clearRdapLookupCache(data.domain);
    return { ok: true, removed };
  });

// Resolves the list of "recent" domains to warm without actually warming them,
// so the client can drive per-domain progress by batching warm requests itself.
export const resolveRecentWarmupTargetsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ recent: z.number().int().min(1).max(50) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { fetchRecentDomainsForWarmup } = await import("@/lib/dropped-domains.server");
    const domains = await fetchRecentDomainsForWarmup(data.recent);
    return { ok: true as const, domains };
  });



// Public, TTL-bounded auto-refresh used by the /drops page.
// - No admin required (drops is a public route).
// - Hard-capped limit to protect RDAP.
// - Honors the configured `rdap_registered_at_ttl_hours` setting so we only
//   touch rows whose availability_checked_at is null or older than the TTL.
export const autoRefreshExpiredAges = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ limit: z.number().min(1).max(60).default(40) }).parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const { checkAvailability } = await import("@/lib/dropped-domains.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ttlHours = await (async () => {
      const { data: row } = await supabaseAdmin
        .from("platform_settings")
        .select("value")
        .eq("key", "rdap_registered_at_ttl_hours")
        .maybeSingle();
      const n = Number((row?.value as { hours?: unknown })?.hours);
      return Number.isFinite(n) && n > 0 ? n : 720; // default 30d
    })();
    const result = await checkAvailability({
      limit: data.limit,
      staleMinutes: ttlHours * 60,
    });
    return { ...result, ttlHours };
  });



// ============ DROP FAVORITES ============

export const toggleDropFavorite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ domain: z.string().min(1).max(253).toLowerCase() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: existing } = await context.supabase
      .from("drop_favorites")
      .select("id")
      .eq("user_id", context.userId)
      .eq("domain", data.domain)
      .maybeSingle();
    if (existing) {
      await context.supabase
        .from("drop_favorites")
        .delete()
        .eq("user_id", context.userId)
        .eq("domain", data.domain);
      return { favorited: false };
    }
    const { error } = await context.supabase
      .from("drop_favorites")
      .insert({ user_id: context.userId, domain: data.domain });
    if (error) throw new Error(error.message);
    return { favorited: true };
  });

export const listMyDropFavorites = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("drop_favorites")
      .select("id, domain, created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { favorites: data ?? [] };
  });

// ============ ADMIN DELETE ============

// Permanently delete one or many dropped_domains rows.
// Bypasses RLS via supabaseAdmin after verifying the caller is an admin.
export const deleteDroppedDomains = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        ids: z.array(z.string().uuid()).min(1).max(500),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    // Snapshot domains for the audit trail before deleting.
    const { data: prev } = await supabaseAdmin
      .from("dropped_domains")
      .select("id, domain")
      .in("id", data.ids);

    const { error, count } = await supabaseAdmin
      .from("dropped_domains")
      .delete({ count: "exact" })
      .in("id", data.ids);
    if (error) throw new Error(error.message);

    await writeAudit({
      category: "content",
      action: "drop.delete",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: data.ids.length === 1 ? data.ids[0] : null,
      details: {
        ids: data.ids,
        domains: (prev ?? []).map((r) => r.domain),
        deleted: count ?? data.ids.length,
      },
    });

    return { ok: true, deleted: count ?? data.ids.length };
  });

export type DropClickRow = {
  id: string;
  created_at: string;
  domain: string;
  registrar: string | null;
  target_url: string;
  referrer: string | null;
  user_agent: string | null;
  ip_hash: string | null;
  converted: boolean;
  converted_at: string | null;
  conversion_amount_cents: number | null;
  conversion_currency: string | null;
  conversion_external_ref: string | null;
  conversion_meta_json: string | null;
};

export const listDropClicksForDomain = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        domain: z.string().min(1).max(255),
        limit: z.number().min(1).max(200).default(50),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("drop_clicks")
      .select(
        "id, created_at, domain, registrar, target_url, referrer, user_agent, ip_hash, converted, converted_at, conversion_amount_cents, conversion_currency, conversion_external_ref, conversion_meta",
      )
      .eq("domain", data.domain)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    const clicks: DropClickRow[] = (rows ?? []).map((r) => {
      const { conversion_meta, ...rest } = r;
      return {
        ...rest,
        conversion_meta_json: conversion_meta == null ? null : JSON.stringify(conversion_meta),
      };
    });
    return { clicks };
  });

// ============ ADMIN DISCOVER / MANUAL IMPORT ============

// Re-scrapes the public drop sources and returns ALL extracted candidates
// (past the automated 500-cap) annotated with whether each is already in the
// dropped_domains table. Read-only — no writes happen here.
export const previewDropCandidates = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { scrapeCandidates } = await import("@/lib/dropped-domains.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { candidates, scanned, sources } = await scrapeCandidates();
    const domains = candidates.map((c) => c.domain);

    // Look up existing rows in one query.
    const existing = new Set<string>();
    if (domains.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < domains.length; i += chunkSize) {
        const chunk = domains.slice(i, i + chunkSize);
        const { data } = await supabaseAdmin
          .from("dropped_domains")
          .select("domain")
          .in("domain", chunk);
        for (const row of data ?? []) existing.add(row.domain);
      }
    }

    const rows = candidates.map((c) => ({
      domain: c.domain,
      tld: c.tld,
      length: c.length,
      score: c.score,
      is_dictionary_word: c.is_dictionary_word,
      already_imported: existing.has(c.domain),
    }));

    return {
      candidates: rows,
      scanned,
      total: rows.length,
      new_count: rows.filter((r) => !r.already_imported).length,
      sources,
    };
  });

// Manually import a chosen subset of scraped candidates into dropped_domains.
export const importDropCandidates = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        domains: z
          .array(
            z.object({
              domain: z.string().min(3).max(64).toLowerCase(),
              tld: z.string().min(2).max(10).toLowerCase(),
              length: z.number().int().min(3).max(64),
              score: z.number().int().min(0).max(200),
              is_dictionary_word: z.boolean(),
            }),
          )
          .min(1)
          .max(500),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    const now = new Date().toISOString();
    const defaultRegistrar = await readDefaultRegistrarValue();
    const domainList = data.domains.map((d) => d.domain);
    const existing = new Set<string>();
    for (let i = 0; i < domainList.length; i += 500) {
      const chunk = domainList.slice(i, i + 500);
      const { data: found } = await supabaseAdmin
        .from("dropped_domains")
        .select("domain")
        .in("domain", chunk);
      for (const row of found ?? []) existing.add(row.domain);
    }
    const newRows = data.domains.filter((r) => !existing.has(r.domain));
    const existingRows = data.domains.filter((r) => existing.has(r.domain));
    let imported = 0;
    if (newRows.length > 0) {
      const { error: insErr, count } = await supabaseAdmin
        .from("dropped_domains")
        .insert(
          newRows.map((r) => ({
            domain: r.domain,
            tld: r.tld,
            length: r.length,
            score: r.score,
            is_dictionary_word: r.is_dictionary_word,
            source: "manual:admin-discover",
            seen_at: now,
            registrar: defaultRegistrar,
          })),
          { count: "exact" },
        );
      if (insErr) throw new Error(insErr.message);
      imported += count ?? newRows.length;
    }
    if (existingRows.length > 0) {
      const { error: upErr } = await supabaseAdmin
        .from("dropped_domains")
        .upsert(
          existingRows.map((r) => ({
            domain: r.domain,
            tld: r.tld,
            length: r.length,
            score: r.score,
            is_dictionary_word: r.is_dictionary_word,
            source: "manual:admin-discover",
            seen_at: now,
          })),
          { onConflict: "domain" },
        );
      if (upErr) throw new Error(upErr.message);
      imported += existingRows.length;
    }
    const count = imported;

    await writeAudit({
      category: "content",
      action: "drop.manual_import",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: null,
      details: {
        count: count ?? data.domains.length,
        domains: data.domains.map((d) => d.domain),
      },
    });

    return { ok: true, imported: count ?? data.domains.length };
  });

// Runs the same automated scrape+store job on demand and reports how many
// domains were newly added to dropped_domains (vs already known).
export const runDropsImportNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { scrapeCandidates, readDropsImportCap } = await import("@/lib/dropped-domains.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    const { candidates, scanned } = await scrapeCandidates();
    const cap = await readDropsImportCap();
    const rows = candidates.slice(0, cap);
    if (rows.length === 0) {
      await writeAudit({
        category: "content",
        action: "drop.import_now",
        actor_id: context.userId,
        target_type: "dropped_domain",
        target_id: null,
        details: { scanned, considered: 0, new_count: 0, updated_count: 0 },
      });
      return { ok: true, scanned, considered: 0, new_count: 0, updated_count: 0 };
    }

    // Determine which of the top-500 candidates are new vs already present.
    const domains = rows.map((r) => r.domain);
    const existing = new Set<string>();
    const chunkSize = 500;
    for (let i = 0; i < domains.length; i += chunkSize) {
      const chunk = domains.slice(i, i + chunkSize);
      const { data } = await supabaseAdmin
        .from("dropped_domains")
        .select("domain")
        .in("domain", chunk);
      for (const row of data ?? []) existing.add(row.domain);
    }
    const newCount = domains.filter((d) => !existing.has(d)).length;
    const updatedCount = domains.length - newCount;

    const now = new Date().toISOString();
    const defaultRegistrar = await readDefaultRegistrarValue();
    const newRows = rows.filter((r) => !existing.has(r.domain));
    const existingRows = rows.filter((r) => existing.has(r.domain));
    if (newRows.length > 0) {
      const { error } = await supabaseAdmin
        .from("dropped_domains")
        .insert(
          newRows.map((r) => ({
            domain: r.domain,
            tld: r.tld,
            length: r.length,
            score: r.score,
            is_dictionary_word: r.is_dictionary_word,
            source: "firecrawl:expireddomains",
            seen_at: now,
            registrar: defaultRegistrar,
          })),
        );
      if (error) throw new Error(error.message);
    }
    if (existingRows.length > 0) {
      const { error } = await supabaseAdmin
        .from("dropped_domains")
        .upsert(
          existingRows.map((r) => ({
            domain: r.domain,
            tld: r.tld,
            length: r.length,
            score: r.score,
            is_dictionary_word: r.is_dictionary_word,
            source: "firecrawl:expireddomains",
            seen_at: now,
          })),
          { onConflict: "domain" },
        );
      if (error) throw new Error(error.message);
    }

    const newDomains = domains.filter((d) => !existing.has(d));
    const autoApproved = await autoApproveNewDrops({
      newDomains,
      rows,
      actorId: context.userId,
    });

    await writeAudit({
      category: "content",
      action: "drop.import_now",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: null,
      details: {
        scanned,
        considered: rows.length,
        new_count: newCount,
        updated_count: updatedCount,
        auto_approved_count: autoApproved.length,
      },
    });

    return {
      ok: true,
      scanned,
      considered: rows.length,
      new_count: newCount,
      updated_count: updatedCount,
      auto_approved_count: autoApproved.length,
    };

  });

// ---- Drops cron schedule (admin) -------------------------------------------

// Validate a 5-field cron expression: "min hour dom mon dow".
// Allows *, */n, comma lists, ranges, and integers within field bounds.
function isValidCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const bounds: [number, number][] = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7],
  ];
  const fieldOk = (raw: string, [lo, hi]: [number, number]): boolean => {
    if (raw === "*") return true;
    return raw.split(",").every((token) => {
      const stepMatch = token.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!stepMatch) return false;
      const [, range, step] = stepMatch;
      if (step && (!/^\d+$/.test(step) || Number(step) < 1)) return false;
      if (range === "*") return true;
      if (range.includes("-")) {
        const [a, b] = range.split("-").map(Number);
        return a >= lo && b <= hi && a <= b;
      }
      const n = Number(range);
      return Number.isInteger(n) && n >= lo && n <= hi;
    });
  };
  return parts.every((p, i) => fieldOk(p, bounds[i]));
}

export const getDropsSchedule = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { data, error } = await context.supabase.rpc("admin_get_drops_schedule");
    if (error) throw new Error(error.message);
    const row = (data ?? {}) as { schedule?: string; active?: boolean; import_cap?: number };
    const schedule = row.schedule ?? "0 6 * * *";

    let last_run_at: string | null = null;
    let last_run_end_at: string | null = null;
    let last_run_status: string | null = null;
    let last_run_message: string | null = null;
    try {
      const { data: health } = await context.supabase.rpc("get_cron_health");
      const job = (health as Array<{
        jobname: string;
        last_start: string | null;
        last_end: string | null;
        last_status: string | null;
        last_return_message: string | null;
      }> | null)?.find((j) => j.jobname === "refresh-dropped-domains-daily");
      if (job) {
        last_run_at = job.last_start;
        last_run_end_at = job.last_end;
        last_run_status = job.last_status;
        last_run_message = job.last_return_message;
      }
    } catch {
      // ignore
    }

    let next_run_at: string | null = null;
    try {
      const { CronExpressionParser } = await import("cron-parser");
      const interval = CronExpressionParser.parse(schedule, { tz: "UTC" });
      next_run_at = interval.next().toDate().toISOString();
    } catch {
      next_run_at = null;
    }

    let last_import_result: {
      at: string;
      actor_id: string | null;
      scanned?: number;
      considered?: number;
      new_count?: number;
      updated_count?: number;
    } | null = null;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: audit } = await supabaseAdmin
        .from("audit_logs")
        .select("created_at, actor_id, details")
        .eq("action", "drop.import_now")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (audit) {
        const d = (audit.details ?? {}) as Record<string, unknown>;
        last_import_result = {
          at: audit.created_at as string,
          actor_id: (audit.actor_id as string | null) ?? null,
          scanned: typeof d.scanned === "number" ? d.scanned : undefined,
          considered: typeof d.considered === "number" ? d.considered : undefined,
          new_count: typeof d.new_count === "number" ? d.new_count : undefined,
          updated_count: typeof d.updated_count === "number" ? d.updated_count : undefined,
        };
      }
    } catch {
      // ignore
    }

    return {
      schedule,
      active: row.active ?? true,
      import_cap: row.import_cap ?? 500,
      last_run_at,
      last_run_end_at,
      last_run_status,
      last_run_message,
      next_run_at,
      last_import_result,
    };
  });

export const updateDropsSchedule = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z
      .object({
        schedule: z.string().min(9).max(120),
        import_cap: z.number().int().min(1).max(500),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    if (!isValidCron(data.schedule)) {
      throw new Error("Invalid cron expression. Use 5 fields: min hour dom mon dow.");
    }
    const { data: result, error } = await context.supabase.rpc("admin_set_drops_schedule", {
      p_schedule: data.schedule,
      p_import_cap: data.import_cap,
    });
    if (error) throw new Error(error.message);
    const row = (result ?? {}) as {
      schedule?: string;
      previous_schedule?: string | null;
      import_cap?: number;
      previous_import_cap?: number | null;
    };

    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "drop.schedule_update",
      actor_id: context.userId,
      target_type: "cron_job",
      target_id: null,
      details: {
        from_schedule: row.previous_schedule ?? null,
        to_schedule: row.schedule ?? data.schedule,
        from_import_cap: row.previous_import_cap ?? null,
        to_import_cap: row.import_cap ?? data.import_cap,
      },
    });

    return {
      ok: true,
      schedule: row.schedule ?? data.schedule,
      import_cap: row.import_cap ?? data.import_cap,
    };
  });

// ---- Public "check for new drops" -----------------------------------------
// Anyone on /drops can hit a small button to trigger a fresh scrape. Guarded
// three ways so the endpoint can't be bashed:
//   1. Admin kill-switch (`public_drops_refresh_enabled` in platform_settings)
//   2. Per-IP rate limit (2 requests / 5 minutes)
//   3. Global cooldown  (10 requests / 5 minutes across the whole site)
export const PUBLIC_DROPS_REFRESH_KEY = "public_drops_refresh_enabled";

export const getPublicDropsRefreshStatus = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("platform_settings")
    .select("value")
    .eq("key", PUBLIC_DROPS_REFRESH_KEY)
    .maybeSingle();
  // Default ON so newcomers see the button until an admin disables it.
  const raw = data?.value;
  const enabled = raw === null || raw === undefined ? true : raw !== false;
  return { enabled };
});

export const publicRefreshDrops = createServerFn({ method: "POST" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { getClientIp, rateLimit } = await import("@/lib/security.server");
  const { getRequest, getCookie, setCookie } = await import("@tanstack/react-start/server");
  const { scrapeCandidates, readDropsImportCap } = await import("@/lib/dropped-domains.server");
  const crypto = await import("node:crypto");

  const req = getRequest();
  const ip = getClientIp(req.headers);
  const userAgent = req.headers.get("user-agent")?.slice(0, 500) ?? null;
  const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32);

  // Per-session identifier via an httpOnly cookie (survives across tabs, resets when cleared).
  const SESSION_COOKIE = "drops_refresh_sid";
  let sessionId = getCookie(SESSION_COOKIE) ?? null;
  if (!sessionId || !/^[a-f0-9]{32}$/.test(sessionId)) {
    sessionId = crypto.randomBytes(16).toString("hex");
    setCookie(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });
  }

  // Best-effort user attribution from bearer token
  let userId: string | null = null;
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    try {
      const token = auth.slice(7);
      const { data } = await supabaseAdmin.auth.getUser(token);
      userId = data.user?.id ?? null;
    } catch { /* anonymous */ }
  }

  const logResult = async (fields: {
    scanned?: number; considered?: number; new_count?: number;
    new_domains?: string[]; status: string; error_message?: string | null;
  }) => {
    try {
      await supabaseAdmin.from("public_drops_refresh_logs").insert({
        user_id: userId,
        ip_hash: ipHash,
        user_agent: userAgent,
        scanned: fields.scanned ?? 0,
        considered: fields.considered ?? 0,
        new_count: fields.new_count ?? 0,
        new_domains: (fields.new_domains ?? []) as never,
        status: fields.status,
        error_message: fields.error_message ?? null,
      });
    } catch (e) {
      console.error("[publicRefreshDrops] log failed", e);
    }
  };

  try {
    const { data: setting } = await supabaseAdmin
      .from("platform_settings")
      .select("value")
      .eq("key", PUBLIC_DROPS_REFRESH_KEY)
      .maybeSingle();
    const raw = setting?.value;
    const enabled = raw === null || raw === undefined ? true : raw !== false;
    if (!enabled) {
      await logResult({ status: "disabled", error_message: "Public drops refresh disabled" });
      throw new Error("Public drops refresh is currently disabled by an administrator.");
    }

    // Layered rate limits (all must pass). Signed-in users get tighter per-user caps
    // so a single account can't hammer the endpoint from multiple IPs/sessions.
    if (userId) {
      const perUserBurst = await rateLimit(`user:${userId}`, "public_drops_refresh", 2, 300);
      if (!perUserBurst) {
        await logResult({ status: "rate_limited_user", error_message: "Per-user burst limit hit" });
        throw new Error("You've checked for new drops recently. Please wait a few minutes and try again.");
      }
      const perUserHourly = await rateLimit(`user:${userId}`, "public_drops_refresh_hourly", 6, 3600);
      if (!perUserHourly) {
        await logResult({ status: "rate_limited_user_hourly", error_message: "Per-user hourly limit hit" });
        throw new Error("Hourly limit reached for your account. Please try again later.");
      }
    }

    const perSessionOk = await rateLimit(`sid:${sessionId}`, "public_drops_refresh", 2, 300);
    if (!perSessionOk) {
      await logResult({ status: "rate_limited_session", error_message: "Per-session rate limit hit" });
      throw new Error("You've checked for new drops recently. Please wait a few minutes and try again.");
    }
    const perSessionHourly = await rateLimit(`sid:${sessionId}`, "public_drops_refresh_hourly", 8, 3600);
    if (!perSessionHourly) {
      await logResult({ status: "rate_limited_session_hourly", error_message: "Per-session hourly limit hit" });
      throw new Error("Hourly limit reached for this browser. Please try again later.");
    }

    const perIpOk = await rateLimit(`ip:${ip}`, "public_drops_refresh", 2, 300);
    if (!perIpOk) {
      await logResult({ status: "rate_limited_ip", error_message: "Per-IP rate limit hit" });
      throw new Error("You've checked for new drops recently. Please wait a few minutes and try again.");
    }
    const perIpHourly = await rateLimit(`ip:${ip}`, "public_drops_refresh_hourly", 10, 3600);
    if (!perIpHourly) {
      await logResult({ status: "rate_limited_ip_hourly", error_message: "Per-IP hourly limit hit" });
      throw new Error("Hourly limit reached for this network. Please try again later.");
    }
    const globalOk = await rateLimit("site", "public_drops_refresh_global", 10, 300);
    if (!globalOk) {
      await logResult({ status: "rate_limited_global", error_message: "Global rate limit hit" });
      throw new Error("Lots of people are checking right now — please try again in a minute.");
    }

    const { candidates, scanned } = await scrapeCandidates();
    const cap = await readDropsImportCap();
    const rows = candidates.slice(0, cap);
    if (rows.length === 0) {
      await logResult({ scanned, considered: 0, new_count: 0, status: "ok" });
      return { ok: true, scanned, considered: 0, new_count: 0, new_domains: [] as string[] };
    }

    const domains = rows.map((r) => r.domain);
    const existing = new Set<string>();
    const chunkSize = 500;
    for (let i = 0; i < domains.length; i += chunkSize) {
      const chunk = domains.slice(i, i + chunkSize);
      const { data } = await supabaseAdmin
        .from("dropped_domains")
        .select("domain")
        .in("domain", chunk);
      for (const row of data ?? []) existing.add(row.domain);
    }
    const newDomains = domains.filter((d) => !existing.has(d));

    const now = new Date().toISOString();
    const defaultRegistrar = await readDefaultRegistrarValue();
    const newRows = rows.filter((r) => !existing.has(r.domain));
    const existingRows = rows.filter((r) => existing.has(r.domain));
    if (newRows.length > 0) {
      const { error } = await supabaseAdmin.from("dropped_domains").insert(
        newRows.map((r) => ({
          domain: r.domain,
          tld: r.tld,
          length: r.length,
          score: r.score,
          is_dictionary_word: r.is_dictionary_word,
          source: "public:refresh-button",
          seen_at: now,
          registrar: defaultRegistrar,
        })),
      );
      if (error) throw new Error(error.message);
    }
    if (existingRows.length > 0) {
      const { error } = await supabaseAdmin.from("dropped_domains").upsert(
        existingRows.map((r) => ({
          domain: r.domain,
          tld: r.tld,
          length: r.length,
          score: r.score,
          is_dictionary_word: r.is_dictionary_word,
          source: "public:refresh-button",
          seen_at: now,
        })),
        { onConflict: "domain" },
      );
      if (error) throw new Error(error.message);
    }

    const autoApproved = await autoApproveNewDrops({
      newDomains,
      rows,
      actorId: userId,
    });

    await logResult({
      scanned,
      considered: rows.length,
      new_count: newDomains.length,
      new_domains: newDomains.slice(0, 100),
      status: "ok",
    });

    return {
      ok: true,
      scanned,
      considered: rows.length,
      new_count: newDomains.length,
      new_domains: newDomains,
      auto_approved_count: autoApproved.length,
    };

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/disabled|recently|checking right now|Hourly limit/i.test(msg)) {
      await logResult({ status: "error", error_message: msg });
    }
    throw err;
  }
});

export const adminListPublicRefreshLogs = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) =>
    z.object({ limit: z.number().int().min(1).max(500).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const limit = data.limit ?? 100;
    const { data: rows, error } = await supabaseAdmin
      .from("public_drops_refresh_logs")
      .select("id, triggered_at, user_id, ip_hash, user_agent, scanned, considered, new_count, new_domains, status, error_message")
      .order("triggered_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);

    const userIds = Array.from(new Set((rows ?? []).map((r) => r.user_id).filter(Boolean))) as string[];
    const profiles = new Map<string, { display_name: string | null }>();
    if (userIds.length) {
      const { data: profRows } = await supabaseAdmin
        .from("profiles")
        .select("id, display_name")
        .in("id", userIds);
      for (const p of profRows ?? []) profiles.set(p.id, { display_name: p.display_name });
    }

    const now = Date.now();
    const in24h = (rows ?? []).filter((r) => now - new Date(r.triggered_at).getTime() < 24 * 60 * 60 * 1000);
    const totalNew24h = in24h.reduce((s, r) => s + (r.new_count ?? 0), 0);

    return {
      rows: (rows ?? []).map((r) => ({
        ...r,
        display_name: r.user_id ? profiles.get(r.user_id)?.display_name ?? null : null,
      })),
      stats: {
        total: rows?.length ?? 0,
        last24h: in24h.length,
        new_domains_24h: totalNew24h,
      },
    };
  });


// Admin toggle for the public "check for new drops" button.
export const setPublicDropsRefreshEnabled = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: unknown) => z.object({ enabled: z.boolean() }).parse(data))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("platform_settings").upsert(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { key: PUBLIC_DROPS_REFRESH_KEY, value: data.enabled as any, updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
    if (error) throw new Error(error.message);

    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "admin",
        action: "drop.public_refresh_toggle",
        actor_id: context.userId,
        target_type: "platform_settings",
        target_id: null,
        details: { enabled: data.enabled },
      });
    } catch {}

    return { ok: true, enabled: data.enabled };
  });


// ---------------------------------------------------------------------------
// Drops visibility rules (NEW ribbon window + auto-hide window for taken drops)
// ---------------------------------------------------------------------------

export type DropsVisibilitySettings = {
  ribbon_hours: number;
  taken_hide_hours: number;
};

const DROPS_VISIBILITY_DEFAULTS: DropsVisibilitySettings = {
  ribbon_hours: 24,
  taken_hide_hours: 72,
};

async function readDropsVisibility(
  supabase: ReturnType<typeof publicClient>,
): Promise<DropsVisibilitySettings> {
  try {
    const { data } = await supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", ["drops_ribbon_hours", "drops_taken_hide_hours"]);
    const map = new Map((data ?? []).map((r) => [r.key, r.value] as const));
    const num = (k: string, d: number) => {
      const v = Number(map.get(k) ?? d);
      return Number.isFinite(v) && v > 0 ? v : d;
    };
    return {
      ribbon_hours: num("drops_ribbon_hours", DROPS_VISIBILITY_DEFAULTS.ribbon_hours),
      taken_hide_hours: num("drops_taken_hide_hours", DROPS_VISIBILITY_DEFAULTS.taken_hide_hours),
    };
  } catch {
    return DROPS_VISIBILITY_DEFAULTS;
  }
}

export const getDropsVisibilitySettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<DropsVisibilitySettings> => readDropsVisibility(publicClient()),
);

export const updateDropsVisibilitySettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        ribbon_hours: z.number().int().min(1).max(24 * 30),
        taken_hide_hours: z.number().int().min(1).max(24 * 30),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<DropsVisibilitySettings> => {
    const rows = [
      { key: "drops_ribbon_hours", value: data.ribbon_hours },
      { key: "drops_taken_hide_hours", value: data.taken_hide_hours },
    ].map((r) => ({ ...r, updated_by: context.userId, updated_at: new Date().toISOString() }));
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(rows, { onConflict: "key" });
    if (error) throw new Error(error.message);
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "admin",
        action: "drops.visibility_update",
        actor_id: context.userId,
        target_type: "platform_settings",
        details: data,
      });
    } catch {}
    return data;
  });

// ---------------------------------------------------------------------------
// Drops auto-approve on import (safety-filtered)
// ---------------------------------------------------------------------------

export type DropsAutoApproveSettings = {
  enabled: boolean;
  min_score: number;
  min_length: number;
  max_length: number;
  require_non_dictionary: boolean;
  allowed_tlds: string[]; // empty = any
};

const DROPS_AUTO_APPROVE_DEFAULTS: DropsAutoApproveSettings = {
  enabled: false,
  min_score: 60,
  min_length: 4,
  max_length: 20,
  require_non_dictionary: false,
  allowed_tlds: [],
};

const AUTO_APPROVE_KEY = "drops_auto_approve";

async function readAutoApproveSettings(
  supabase: ReturnType<typeof publicClient>,
): Promise<DropsAutoApproveSettings> {
  try {
    const { data } = await supabase
      .from("platform_settings")
      .select("value")
      .eq("key", AUTO_APPROVE_KEY)
      .maybeSingle();
    const v = (data?.value ?? {}) as Partial<DropsAutoApproveSettings>;
    return {
      enabled: Boolean(v.enabled ?? DROPS_AUTO_APPROVE_DEFAULTS.enabled),
      min_score: Number.isFinite(Number(v.min_score)) ? Number(v.min_score) : DROPS_AUTO_APPROVE_DEFAULTS.min_score,
      min_length: Number.isFinite(Number(v.min_length)) ? Number(v.min_length) : DROPS_AUTO_APPROVE_DEFAULTS.min_length,
      max_length: Number.isFinite(Number(v.max_length)) ? Number(v.max_length) : DROPS_AUTO_APPROVE_DEFAULTS.max_length,
      require_non_dictionary: Boolean(v.require_non_dictionary ?? DROPS_AUTO_APPROVE_DEFAULTS.require_non_dictionary),
      allowed_tlds: Array.isArray(v.allowed_tlds) ? v.allowed_tlds.map(String) : [],
    };
  } catch {
    return DROPS_AUTO_APPROVE_DEFAULTS;
  }
}

export const getDropsAutoApproveSettings = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<DropsAutoApproveSettings> => {
    // Read via the authenticated admin client — platform_settings RLS is admin-only,
    // so an anon read always returned defaults and made saved values look "reset".
    return readAutoApproveSettings(context.supabase as ReturnType<typeof publicClient>);
  });

export const updateDropsAutoApproveSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        min_score: z.number().int().min(0).max(200),
        min_length: z.number().int().min(1).max(64),
        max_length: z.number().int().min(1).max(64),
        require_non_dictionary: z.boolean(),
        allowed_tlds: z.array(z.string().min(1).max(20)).max(50).default([]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<DropsAutoApproveSettings> => {
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        [{ key: AUTO_APPROVE_KEY, value: data as any, updated_by: context.userId, updated_at: new Date().toISOString() }],
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "admin",
        action: "drops.auto_approve_update",
        actor_id: context.userId,
        target_type: "platform_settings",
        details: data,
      });
    } catch {}
    return data;
  });

// Shared helper: auto-approve freshly-inserted drops matching the safety filter.
// Returns the list of domains that were auto-approved.
export async function autoApproveNewDrops(params: {
  newDomains: string[];
  rows: Array<{ domain: string; tld: string; length: number; score: number; is_dictionary_word: boolean }>;
  actorId: string | null;
  bypassFilter?: boolean;
}): Promise<string[]> {
  if (params.newDomains.length === 0) return [];
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const newSet = new Set(params.newDomains);
  let eligible: string[];
  if (params.bypassFilter) {
    // Trusted source: approve every new domain regardless of the safety filter.
    eligible = params.rows.filter((r) => newSet.has(r.domain)).map((r) => r.domain);
  } else {
    const s = await readAutoApproveSettings(supabaseAdmin as unknown as ReturnType<typeof publicClient>);
    if (!s.enabled) return [];
    const allowSet = new Set(s.allowed_tlds.map((t) => t.toLowerCase().replace(/^\./, "")));
    eligible = params.rows
      .filter((r) => newSet.has(r.domain))
      .filter((r) =>
        r.score >= s.min_score &&
        r.length >= s.min_length &&
        r.length <= s.max_length &&
        (!s.require_non_dictionary || !r.is_dictionary_word) &&
        (allowSet.size === 0 || allowSet.has(String(r.tld).toLowerCase().replace(/^\./, "")))
      )
      .map((r) => r.domain);
  }
  if (eligible.length === 0) return [];

  const { error } = await supabaseAdmin
    .from("dropped_domains")
    .update({
      status: "approved",
      reviewed_at: new Date().toISOString(),
      reviewed_by: params.actorId,
    })
    .in("domain", eligible)
    .eq("status", "pending");
  if (error) {
    console.warn("[auto-approve] update failed", error.message);
    return [];
  }
  try {
    void import("@/lib/dropped-domains.server").then(({ warmRdapLookupCache }) =>
      warmRdapLookupCache(eligible.slice(0, 50)).catch((e) =>
        console.warn("[auto-approve] warm failed", e),
      ),
    );
  } catch {}
  try {
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "drop.auto_approve",
      actor_id: params.actorId,
      target_type: "dropped_domain",
      target_id: null,
      details: { count: eligible.length, domains: eligible.slice(0, 100) },
    });
  } catch {}
  return eligible;
}

// Curated feed catalog exposed to the admin UI.
export const KNOWN_DROP_FEEDS: { id: string; label: string; url: string }[] = [
  { id: "humbleworth-gems",        label: "Humbleworth — Gems (today)",         url: "https://humbleworth.com/gems" },
  { id: "expireddomains-com",      label: "ExpiredDomains — Deleted .com",      url: "https://www.expireddomains.net/deleted-com-domains/" },
  { id: "expireddomains-net",      label: "ExpiredDomains — Deleted .net",      url: "https://www.expireddomains.net/deleted-net-domains/" },
  { id: "expireddomains-org",      label: "ExpiredDomains — Deleted .org",      url: "https://www.expireddomains.net/deleted-org-domains/" },
  { id: "expireddomains-combined", label: "ExpiredDomains — Combined expiring", url: "https://member.expireddomains.net/domains/combinedexpired/" },
  { id: "dropcatch-today",         label: "DropCatch — Today's list",           url: "https://www.dropcatch.com/domain/todaysList" },
  { id: "namejet-featured",        label: "NameJet — Featured drops",           url: "https://www.namejet.com/featured-auctions" },
  { id: "snapnames-upcoming",      label: "SnapNames — Upcoming",               url: "https://www.snapnames.com/UpcomingAuctions.action" },
];

// Scan a single expiring-drop feed URL, diff against dropped_domains, insert
// new rows, refresh seen_at on existing ones, and run the auto-approve filter.
// Returns a report so the admin UI can show what was found and what was new.
export const scanDropFeed = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({
      feed_url: z.string().url().max(500),
      feed_label: z.string().max(120).optional(),
    }).parse(raw),
  )
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as never);
    const { scrapeCandidatesFromUrls, readDropsImportCap } = await import("@/lib/dropped-domains.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { writeAudit } = await import("@/lib/audit.server");

    const { candidates, scanned, sources } = await scrapeCandidatesFromUrls([data.feed_url]);
    const source = sources[0];
    if (source && !source.ok) {
      throw new Error(`Feed scrape failed: ${source.error ?? "unknown error"}`);
    }
    const cap = await readDropsImportCap();
    const rows = candidates.slice(0, cap);

    if (rows.length === 0) {
      await writeAudit({
        category: "content",
        action: "drop.feed_scan",
        actor_id: context.userId,
        target_type: "dropped_domain",
        target_id: null,
        details: { feed_url: data.feed_url, scanned, considered: 0, new_count: 0 },
      });
      return {
        ok: true,
        feed_url: data.feed_url,
        scanned,
        considered: 0,
        new_count: 0,
        updated_count: 0,
        auto_approved_count: 0,
        new_domains: [] as string[],
        auto_approved_domains: [] as string[],
      };
    }

    // De-dup within the batch first (normalize + collapse repeats).
    // Extractor already lowercases, but be defensive: same feed can list a
    // domain multiple times, and the DB has UNIQUE(domain) which would 409.
    const seen = new Set<string>();
    const uniqueRows: typeof rows = [];
    for (const r of rows) {
      const key = r.domain.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      uniqueRows.push({ ...r, domain: key });
    }

    // Diff against existing DB rows (chunked to keep the IN() list reasonable)
    const domains = uniqueRows.map((r) => r.domain);
    const existing = new Set<string>();
    const chunkSize = 500;
    for (let i = 0; i < domains.length; i += chunkSize) {
      const chunk = domains.slice(i, i + chunkSize);
      const { data: existRows } = await supabaseAdmin
        .from("dropped_domains")
        .select("domain")
        .in("domain", chunk);
      for (const row of existRows ?? []) existing.add(row.domain);
    }
    const newDomains = domains.filter((d) => !existing.has(d));
    const updatedCount = domains.length - newDomains.length;

    const now = new Date().toISOString();
    const defaultRegistrar = await readDefaultRegistrarValue();
    const sourceTag = `feed-scan:${data.feed_url}`.slice(0, 200);
    const newRows = uniqueRows.filter((r) => !existing.has(r.domain));
    const existingRows = uniqueRows.filter((r) => existing.has(r.domain));

    // Race-safe: use upsert with ignoreDuplicates so concurrent scans can't
    // 23505 each other. UNIQUE(domain) is the definitive guard; this just
    // avoids throwing when the other scan wins. Individual row failures
    // (unique/check constraints, normalization) are captured and reported
    // rather than aborting the whole scan.
    type RowFailure = { domain: string; code: string | null; reason: string; phase: "insert" | "update" };
    const failures: RowFailure[] = [];
    let insertedCount = 0;
    let refreshedCount = 0;

    const classifyPgError = (err: { code?: string | null; message?: string | null } | null) => {
      const code = err?.code ?? null;
      const message = (err?.message ?? "unknown error").toString();
      let reason = message;
      if (code === "23505") reason = "duplicate domain (unique constraint)";
      else if (code === "23514") reason = "failed check constraint (normalization/format)";
      else if (code === "23502") reason = "missing required field";
      return { code, reason };
    };

    const insertPayload = (r: (typeof newRows)[number]) => ({
      domain: r.domain,
      tld: r.tld,
      length: r.length,
      score: r.score,
      is_dictionary_word: r.is_dictionary_word,
      source: sourceTag,
      seen_at: now,
      registrar: defaultRegistrar,
    });
    const updatePayload = (r: (typeof existingRows)[number]) => ({
      domain: r.domain,
      tld: r.tld,
      length: r.length,
      score: r.score,
      is_dictionary_word: r.is_dictionary_word,
      source: sourceTag,
      seen_at: now,
    });

    if (newRows.length > 0) {
      const { error } = await supabaseAdmin
        .from("dropped_domains")
        .upsert(newRows.map(insertPayload), { onConflict: "domain", ignoreDuplicates: true });
      if (error) {
        // Fall back to per-row inserts so a single bad domain doesn't kill the batch.
        for (const r of newRows) {
          const { error: rowErr } = await supabaseAdmin
            .from("dropped_domains")
            .upsert([insertPayload(r)], { onConflict: "domain", ignoreDuplicates: true });
          if (rowErr) {
            const { code, reason } = classifyPgError(rowErr as never);
            failures.push({ domain: r.domain, code, reason, phase: "insert" });
          } else {
            insertedCount += 1;
          }
        }
      } else {
        insertedCount = newRows.length;
      }
    }

    if (existingRows.length > 0) {
      const { error } = await supabaseAdmin
        .from("dropped_domains")
        .upsert(existingRows.map(updatePayload), { onConflict: "domain" });
      if (error) {
        for (const r of existingRows) {
          const { error: rowErr } = await supabaseAdmin
            .from("dropped_domains")
            .upsert([updatePayload(r)], { onConflict: "domain" });
          if (rowErr) {
            const { code, reason } = classifyPgError(rowErr as never);
            failures.push({ domain: r.domain, code, reason, phase: "update" });
          } else {
            refreshedCount += 1;
          }
        }
      } else {
        refreshedCount = existingRows.length;
      }
    }

    // Exclude failed inserts from the auto-approve set so we don't try to
    // approve domains that never landed.
    const failedDomains = new Set(failures.map((f) => f.domain));
    const insertedDomains = newDomains.filter((d) => !failedDomains.has(d));

    // Humbleworth's Gems list is a hand-curated, high-signal source — approve
    // every new domain from it and skip the generic safety filter.
    const isHumbleworth = /(^|\.)humbleworth\.com$/i.test(new URL(data.feed_url).hostname);
    const autoApproved = await autoApproveNewDrops({
      newDomains: insertedDomains,
      rows,
      actorId: context.userId,
      bypassFilter: isHumbleworth,
    });


    await writeAudit({
      category: "content",
      action: "drop.feed_scan",
      actor_id: context.userId,
      target_type: "dropped_domain",
      target_id: null,
      details: {
        feed_url: data.feed_url,
        feed_label: data.feed_label ?? null,
        scanned,
        considered: rows.length,
        new_count: insertedDomains.length,
        updated_count: refreshedCount,
        auto_approved_count: autoApproved.length,
        failed_count: failures.length,
        failure_codes: Array.from(new Set(failures.map((f) => f.code).filter(Boolean))),
      },
    });

    return {
      ok: true,
      feed_url: data.feed_url,
      scanned,
      considered: rows.length,
      new_count: insertedDomains.length,
      updated_count: refreshedCount,
      auto_approved_count: autoApproved.length,
      failed_count: failures.length,
      failures: failures.slice(0, 200),
      new_domains: insertedDomains.slice(0, 500),
      auto_approved_domains: autoApproved.slice(0, 500),
    };
  });


// Read-only accessor for the curated feed catalog.
export const listKnownDropFeeds = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    return { feeds: KNOWN_DROP_FEEDS };
  });


// Admin: re-normalize (lowercase/trim) and validate every stored dropped domain.
// Ensures all rows comply with the DB CHECK/UNIQUE/normalize-trigger rules.
export const renormalizeDroppedDomains = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await ensureAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const DOMAIN_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.[a-z0-9-]{1,63})+$/;

    const pageSize = 1000;
    let from = 0;
    let scanned = 0;
    let alreadyNormalized = 0;
    let normalized = 0;
    let duplicatesRemoved = 0;
    const invalid: { id: string; domain: string; reason: string }[] = [];

    while (true) {
      const { data: rows, error } = await supabaseAdmin
        .from("dropped_domains")
        .select("id, domain")
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      if (!rows || rows.length === 0) break;

      let deletedThisPage = 0;

      for (const row of rows) {
        scanned += 1;
        const raw = row.domain ?? "";
        const norm = raw.trim().toLowerCase();

        if (!norm || !DOMAIN_RE.test(norm)) {
          invalid.push({ id: row.id, domain: raw, reason: "invalid_format" });
          continue;
        }

        if (norm === raw) {
          alreadyNormalized += 1;
          continue;
        }

        const { data: existing, error: exErr } = await supabaseAdmin
          .from("dropped_domains")
          .select("id")
          .eq("domain", norm)
          .neq("id", row.id)
          .maybeSingle();
        if (exErr) throw new Error(exErr.message);

        if (existing) {
          const { error: delErr } = await supabaseAdmin
            .from("dropped_domains")
            .delete()
            .eq("id", row.id);
          if (delErr) throw new Error(delErr.message);
          duplicatesRemoved += 1;
          deletedThisPage += 1;
        } else {
          const { error: upErr } = await supabaseAdmin
            .from("dropped_domains")
            .update({ domain: norm })
            .eq("id", row.id);
          if (upErr) throw new Error(upErr.message);
          normalized += 1;
        }
      }

      if (rows.length < pageSize) break;
      from += rows.length - deletedThisPage;
    }

    return {
      ok: true,
      scanned,
      already_normalized: alreadyNormalized,
      normalized,
      duplicates_removed: duplicatesRemoved,
      invalid_count: invalid.length,
      invalid: invalid.slice(0, 200),
    };
  });


