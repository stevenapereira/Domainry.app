// Composable admin gate for state-changing server functions.
//
// Layers on top of `requireSupabaseAuth`:
//   1. Re-checks the caller's `admin` role server-side via has_role RPC
//      (never trust a client-supplied claim).
//   2. Enforces same-origin for state-changing requests (POST/PUT/PATCH/
//      DELETE) using Origin / Sec-Fetch-Site headers. TanStack server fns
//      already require a bearer token attached via JS (not a cookie), which
//      largely defeats classic CSRF; this adds defense-in-depth against
//      credentialed cross-origin fetches from a compromised extension or
//      injected script.
//   3. Optionally allows `auditor` role for read-only endpoints.
import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";


const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Cap logged header values so a hostile client can't flood logs with a
// megabyte-long Referer / X-Forwarded-Host.
const MAX_LOG_FIELD = 256;

function safeField(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > MAX_LOG_FIELD ? `${trimmed.slice(0, MAX_LOG_FIELD)}…` : trimmed;
}

function safeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return safeField(new URL(value).host);
  } catch {
    return null;
  }
}

export interface OriginRejectionDetails {
  reason:
    | "cross_site"
    | "missing_host"
    | "invalid_origin"
    | "origin_mismatch"
    | "invalid_referer"
    | "referer_mismatch"
    | "missing_origin_referer";
  method: string;
  hostSeen: string | null;
  forwardedHostSeen: string | null;
  originHost: string | null;
  refererHost: string | null;
  secFetchSite: string | null;
  correlationId: string | null;
}

// Overridable sink so tests can capture output without polluting console.
// Defaults to a single `console.warn` with a JSON payload — one line per
// rejection, greppable in worker logs.
export type OriginRejectionLogger = (details: OriginRejectionDetails) => void;

const defaultOriginRejectionLogger: OriginRejectionLogger = (details) => {
  // eslint-disable-next-line no-console
  console.warn(
    `[admin-origin-guard] rejected ${JSON.stringify({
      event: "admin_origin_rejected",
      ...details,
    })}`,
  );
};

let originRejectionLogger: OriginRejectionLogger = defaultOriginRejectionLogger;

export function setOriginRejectionLogger(fn: OriginRejectionLogger | null): void {
  originRejectionLogger = fn ?? defaultOriginRejectionLogger;
}

export function assertSameOrigin(request: Request, correlationId?: string): void {
  if (!STATE_CHANGING.has(request.method.toUpperCase())) return;
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const host = request.headers.get("host");
  const forwardedHost =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("x-original-host") ??
    null;

  const baseDetails = {
    method: request.method.toUpperCase(),
    hostSeen: safeField(host),
    forwardedHostSeen: safeField(forwardedHost),
    originHost: safeHost(origin),
    refererHost: safeHost(referer),
    secFetchSite: safeField(site),
    correlationId: safeField(correlationId ?? null),
  };

  const reject = (
    reason: OriginRejectionDetails["reason"],
    message: string,
  ): never => {
    originRejectionLogger({ reason, ...baseDetails });
    throw new Error(message);
  };

  // Modern browsers: only "same-origin" and "same-site" are trusted for
  // credentialed writes; "none" means user-initiated (address bar) and is
  // rejected for API mutations; "cross-site" is rejected outright.
  if (site && site !== "same-origin" && site !== "same-site") {
    reject("cross_site", "Forbidden: cross-site admin request rejected");
  }

  const allowedHosts = new Set<string>();
  if (host) allowedHosts.add(host);
  if (forwardedHost) {
    for (const h of forwardedHost.split(",")) {
      const trimmed = h.trim();
      if (trimmed) allowedHosts.add(trimmed);
    }
  }
  if (allowedHosts.size === 0) {
    reject("missing_host", "Forbidden: missing host header");
  }

  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      reject("invalid_origin", "Forbidden: invalid origin");
      return;
    }
    if (!allowedHosts.has(originHost)) {
      reject("origin_mismatch", "Forbidden: admin request origin mismatch");
    }
    return;
  }
  if (referer) {
    let refererHost: string;
    try {
      refererHost = new URL(referer).host;
    } catch {
      reject("invalid_referer", "Forbidden: invalid referer");
      return;
    }
    if (!allowedHosts.has(refererHost)) {
      reject("referer_mismatch", "Forbidden: admin request referer mismatch");
    }
    return;
  }

  // No Origin and no Referer on a state-changing admin call → reject.
  reject(
    "missing_origin_referer",
    "Forbidden: missing origin/referer on admin request",
  );
}


export function getOrCreateCorrelationId(request: Request): string {
  const existing =
    request.headers.get("x-correlation-id") ??
    request.headers.get("x-request-id") ??
    request.headers.get("cf-ray");
  if (existing && existing.trim()) return existing.trim().slice(0, 128);
  try {
    return crypto.randomUUID();
  } catch {
    return `cid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export const requireAdmin = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const { guard } = await import("./require-admin.server");
    await guard(context, false);
    return next({ context: { isAdmin: true as const } });
  });

export const requireAdminOrAuditor = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const { guard } = await import("./require-admin.server");
    const { isAdmin, isAuditor } = await guard(context, true);
    return next({ context: { isAdmin, isAuditor } });
  });

