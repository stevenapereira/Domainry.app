import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { humbleworthUpstreamStatus } from "@/lib/dropped-domains.functions";

// Lightweight health check for the /drops page. Confirms each required
// integration is reachable and returns a clear per-check status. Safe to
// expose publicly: no secrets, no PII, no query payloads leaked back.
//
// Checks performed:
//   - database:    reachable via publishable key + can read dropped_domains
//   - humbleworth: circuit breaker not tripped (in-cooldown ⇒ degraded)
//   - rdap:        rdap.org root document reachable (HEAD, short timeout)
//
// Overall status: "healthy" if every check ok, "degraded" if any non-critical
// check is failing, "unhealthy" if the database is unreachable. HTTP 200 for
// healthy/degraded so uptime pingers can distinguish, 503 for unhealthy.

type CheckStatus = "ok" | "degraded" | "fail";
type Check = {
  name: string;
  status: CheckStatus;
  message: string;
  latencyMs: number;
};

async function timed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const start = Date.now();
  const result = await fn();
  return { result, ms: Date.now() - start };
}

async function checkDatabase(): Promise<Check> {
  const start = Date.now();
  try {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) {
      return {
        name: "database",
        status: "fail",
        message: "Backend credentials not configured",
        latencyMs: Date.now() - start,
      };
    }
    const supabase = createClient<Database>(url, key, {
      auth: { persistSession: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
            h.delete("Authorization");
          }
          h.set("apikey", key);
          return fetch(input, { ...init, headers: h });
        },
      },
    });
    const { error } = await supabase
      .from("dropped_domains")
      .select("id", { count: "exact", head: true })
      .limit(1);
    if (error) {
      return {
        name: "database",
        status: "fail",
        message: `Query failed: ${error.code ?? "unknown"}`,
        latencyMs: Date.now() - start,
      };
    }
    return {
      name: "database",
      status: "ok",
      message: "Reachable",
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      name: "database",
      status: "fail",
      message: "Unreachable",
      latencyMs: Date.now() - start,
    };
  }
}

function checkHumbleworth(): Check {
  const start = Date.now();
  const s = humbleworthUpstreamStatus();
  if (s.healthy) {
    return {
      name: "humbleworth",
      status: "ok",
      message: "Circuit breaker closed",
      latencyMs: Date.now() - start,
    };
  }
  const cooldownMs = s.unhealthyUntil ? Math.max(0, s.unhealthyUntil - Date.now()) : 0;
  return {
    name: "humbleworth",
    status: "degraded",
    message: `In cooldown for ${Math.round(cooldownMs / 1000)}s (${s.consecutiveFailures} recent failures)`,
    latencyMs: Date.now() - start,
  };
}

async function checkRdap(): Promise<Check> {
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch("https://rdap.org/", {
      method: "HEAD",
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));
    if (res.ok || res.status === 405 || res.status === 404) {
      return {
        name: "rdap",
        status: "ok",
        message: `HTTP ${res.status}`,
        latencyMs: Date.now() - start,
      };
    }
    return {
      name: "rdap",
      status: "degraded",
      message: `Unexpected HTTP ${res.status}`,
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      name: "rdap",
      status: "degraded",
      message: "Unreachable or timed out",
      latencyMs: Date.now() - start,
    };
  }
}

export const Route = createFileRoute("/api/public/health/drops")({
  server: {
    handlers: {
      GET: async () => {
        const { result: checks, ms: totalMs } = await timed(async () =>
          Promise.all([checkDatabase(), Promise.resolve(checkHumbleworth()), checkRdap()]),
        );
        const dbCheck = checks.find((c) => c.name === "database")!;
        const anyDegraded = checks.some((c) => c.status !== "ok");
        const overall: "healthy" | "degraded" | "unhealthy" =
          dbCheck.status === "fail" ? "unhealthy" : anyDegraded ? "degraded" : "healthy";

        const body = {
          status: overall,
          checkedAt: new Date().toISOString(),
          durationMs: totalMs,
          checks,
        };
        return new Response(JSON.stringify(body), {
          status: overall === "unhealthy" ? 503 : 200,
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
