import { createFileRoute } from "@tanstack/react-router";
import {
  humbleworthUpstreamStatus,
  valuationCacheStats,
} from "@/lib/dropped-domains.functions";

// Public health endpoint. Returns a sanitized JSON summary — no error strings,
// no PII, safe to expose to uptime pingers, status pages, and external monitors.
// Consumers: shape is stable; adding fields is fine, renaming is a breaking change.
export const Route = createFileRoute("/api/public/health/humbleworth")({
  server: {
    handlers: {
      GET: async () => {
        const upstream = humbleworthUpstreamStatus();
        const cache = valuationCacheStats();
        const now = Date.now();
        const cooldownRemainingMs = upstream.unhealthyUntil
          ? Math.max(0, upstream.unhealthyUntil - now)
          : 0;
        const body = {
          status: upstream.healthy ? "healthy" : "cooldown",
          upstream: {
            healthy: upstream.healthy,
            consecutiveFailures: upstream.consecutiveFailures,
            cooldownRemainingMs,
            lastProbeAt: upstream.lastProbeAt,
          },
          cache: {
            size: cache.size,
            max: cache.max,
            hitRate: cache.hitRate,
            hits: cache.hits,
            misses: cache.misses,
            evictions: cache.evictions,
            expired: cache.expired,
          },
          checkedAt: new Date(now).toISOString(),
        };
        return new Response(JSON.stringify(body), {
          status: upstream.healthy ? 200 : 503,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
            "access-control-allow-origin": "*",
          },
        });
      },
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        }),
    },
  },
});
