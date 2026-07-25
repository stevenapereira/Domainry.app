import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type ProbeSummary = {
  name: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
};


export type HealthCheck = {
  name: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
};

export type HealthResult = {
  ok: boolean;
  checkedAt: string;
  upstreamBlocked?: boolean;
  hint?: string;
  checks: HealthCheck[];
  error?: string;
};

export type HealthLink = {
  name: string;
  href: string;
  description: string;
  probeUrl?: string;
};

// Feature-flag: even for admins, internal endpoint URLs are hidden from
// server responses unless AUTH_HEALTH_EXPOSE_URLS === "true". Off by
// default — probe results carry only generic labels + status + latency.
export function isInternalUrlExposureEnabled(): boolean {
  try {
    return String(process.env.AUTH_HEALTH_EXPOSE_URLS ?? "").toLowerCase() === "true";
  } catch {
    return false;
  }
}

// Redacts any http(s)://... substring in a string; leaves non-URL text intact.
export function scrubUrls(input: string | undefined | null): string | undefined {
  if (input == null) return undefined;
  const s = String(input);
  return s.replace(/https?:\/\/[^\s"'`)]+/gi, "[redacted-url]");
}



async function timedFetch(name: string, url: string, init?: RequestInit): Promise<HealthCheck> {
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { ...init, signal: controller.signal });
    clearTimeout(timer);
    return { name, ok: res.ok, status: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      name,
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Exported for tests: the RBAC gate every auth-health server fn runs before
// touching any privileged data. Throws "Forbidden" for non-admin callers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function assertAdmin(context: any) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}


export const runAuthHealthCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HealthResult> => {
    await assertAdmin(context);

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) {
      return {
        ok: false,
        checkedAt: new Date().toISOString(),
        checks: [],
        error: "Backend env not configured",
      };
    }

    const checks: HealthCheck[] = [];
    const raw: HealthCheck[] = [];
    raw.push(await timedFetch("Auth configuration", `${url}/auth/v1/settings`, { headers: { apikey: key } }));
    raw.push(await timedFetch("Sign-in service", `${url}/auth/v1/health`, { headers: { apikey: key } }));
    raw.push(await timedFetch("Data API", `${url}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}` } }));
    // Only surface generic label/status/latency to the client — never raw URLs.
    for (const c of raw) checks.push({ name: c.name, ok: c.ok, status: c.status, latencyMs: c.latencyMs, error: c.error ? "unreachable" : undefined });


    const ok = checks.every((c) => c.ok);
    const upstreamBlocked = checks.some(
      (c) => c.status && [502, 520, 521, 522, 523, 524, 525, 526, 527, 530].includes(c.status),
    );
    const checkedAt = new Date().toISOString();

    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "auth_health.check",
        actor_id: context.userId ?? null,
        actor_email: (context.claims as { email?: string } | null)?.email ?? null,
        target_type: "auth_health",
        details: { ok, upstreamBlocked, checkedAt, checks: raw },
      });
    } catch {
      // audit failures never block the response
    }

    // Defense-in-depth: scrub any accidental URL-shaped substrings from
    // client-facing text unless the exposure flag is enabled.
    const expose = isInternalUrlExposureEnabled();
    const safeChecks = expose
      ? checks
      : checks.map((c) => ({
          ...c,
          name: scrubUrls(c.name) ?? c.name,
          error: scrubUrls(c.error),
        }));

    return {
      ok,
      checkedAt,
      upstreamBlocked,
      hint: upstreamBlocked
        ? "An upstream service is unreachable from the edge."
        : ok
          ? "All checks passed."
          : "One or more services are degraded.",
      checks: safeChecks,
    };

  });



export const getAuthHealthLinks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HealthLink[]> => {
    await assertAdmin(context);
    // Only app-local, non-sensitive routes are surfaced. Backend service
    // probes run server-side and are keyed by generic labels — the client
    // never receives raw backend URLs.
    const expose = isInternalUrlExposureEnabled();
    const url = expose ? process.env.SUPABASE_URL : undefined;
    const links: HealthLink[] = [
      { name: "App sign-in route", href: "/auth", description: "In-app route" },
      { name: "OAuth callback", href: "/auth?mode=signin", description: "Redirect target" },
      { name: "Sign-in service", href: "", description: "Backend probe (server-run)", ...(url ? { probeUrl: `${url}/auth/v1/health` } : {}) },
      { name: "Auth configuration", href: "", description: "Backend probe (server-run)", ...(url ? { probeUrl: `${url}/auth/v1/settings` } : {}) },
      { name: "Data API", href: "", description: "Backend probe (server-run)", ...(url ? { probeUrl: `${url}/rest/v1/` } : {}) },
    ];
    return links;

  });


export const logAuthHealthOpen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    await assertAdmin(context);
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "auth_health.open",
        actor_id: context.userId ?? null,
        actor_email: (context.claims as { email?: string } | null)?.email ?? null,
        target_type: "auth_health",
        details: { openedAt: new Date().toISOString() },
      });
    } catch {
      // ignore
    }
    return { ok: true };
  });

// Non-admin attempted to access the Auth health UI. Authenticated (so we
// can record the user id) but does NOT run assertAdmin — the whole point
// is to capture denied access. Records route + user id + timestamp.
export const logAuthHealthDenied = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { route?: string } | undefined) => ({
    route: typeof input?.route === "string" ? input.route.slice(0, 512) : null,
  }))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      const ip =
        getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ??
        getRequestHeader("cf-connecting-ip") ??
        null;
      const userAgent = getRequestHeader("user-agent") ?? null;
      await writeAudit({
        category: "security",
        action: "auth_health.denied",
        actor_id: context.userId ?? null,
        actor_email: (context.claims as { email?: string } | null)?.email ?? null,
        target_type: "auth_health",
        details: {
          deniedAt: new Date().toISOString(),
          route: data.route,
          userId: context.userId ?? null,
          ip,
          userAgent,
        },
      });
    } catch {
      // ignore — audit best-effort
    }
    return { ok: true };
  });

export const logAuthHealthProbes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { results: ProbeSummary[] }) => input)
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    await assertAdmin(context);
    const results = Array.isArray(data.results) ? data.results.slice(0, 50) : [];
    const passed = results.filter((r) => r.ok).length;
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "auth_health.probe",
        actor_id: context.userId ?? null,
        actor_email: (context.claims as { email?: string } | null)?.email ?? null,
        target_type: "auth_health",
        details: {
          probedAt: new Date().toISOString(),
          total: results.length,
          passed,
          failed: results.length - passed,
          results,
        },
      });
    } catch {
      // ignore
    }
    return { ok: true };
  });

// Server-side probe: fetches each link from the worker and ALWAYS writes an
// audit row (with timestamp + user id) before returning results. Unlike the
// client-side probe helper this cannot be silently skipped by a malicious
// admin because the audit write happens on the server in the same handler
// that returns the results.
export const serverProbeAuthHealth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ probedAt: string; results: ProbeSummary[] }> => {
    await assertAdmin(context);

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;
    // Internal probe targets — kept server-side. Only the generic `label`
    // and probe outcome are returned to the caller; raw URLs never leave
    // the worker.
    const targets: { label: string; url: string }[] = [];
    if (url) {
      targets.push(
        { label: "Sign-in service", url: `${url}/auth/v1/health` },
        { label: "Auth configuration", url: `${url}/auth/v1/settings` },
        { label: "Data API", url: `${url}/rest/v1/` },
      );
    }

    const results: ProbeSummary[] = await Promise.all(
      targets.map(async (t): Promise<ProbeSummary> => {
        const started = Date.now();
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          const res = await fetch(t.url, {
            headers: key ? { apikey: key } : undefined,
            signal: controller.signal,
          });
          clearTimeout(timer);
          return {
            name: t.label,
            ok: res.status >= 200 && res.status < 500,
            status: res.status,
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          return {
            name: t.label,
            ok: false,
            latencyMs: Date.now() - started,
            error: err instanceof Error ? "unreachable" : "unreachable",
          };
        }
      }),

    );

    const probedAt = new Date().toISOString();
    const passed = results.filter((r) => r.ok).length;

    // Audit write is awaited and NOT swallowed silently — a failure here
    // becomes a server 500 so the probe request is never returned without a
    // recorded audit row.
    const { writeAudit } = await import("@/lib/audit.server");
    let ip: string | null = null;
    let userAgent: string | null = null;
    try {
      ip =
        getRequestHeader("cf-connecting-ip") ??
        getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ??
        null;
      userAgent = getRequestHeader("user-agent") ?? null;
    } catch {
      // request headers not available in some test envs
    }
    await writeAudit({
      category: "security",
      action: "auth_health.server_probe",
      actor_id: context.userId ?? null,
      actor_email: (context.claims as { email?: string } | null)?.email ?? null,
      target_type: "auth_health",
      ip,
      user_agent: userAgent,
      details: {
        probedAt,
        total: results.length,
        passed,
        failed: results.length - passed,
        results,
      },
    });

    // Client-facing results are scrubbed of any URL-shaped substrings unless
    // the exposure flag is enabled. Audit log above keeps the unscrubbed copy.
    const expose = isInternalUrlExposureEnabled();
    const safeResults = expose
      ? results
      : results.map((r) => ({
          ...r,
          name: scrubUrls(r.name) ?? r.name,
          error: scrubUrls(r.error),
        }));

    return { probedAt, results: safeResults };

  });

