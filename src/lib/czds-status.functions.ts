/**
 * CZDS status: authenticates against ICANN CZDS, lists per-TLD request
 * approvals, correlates with the admin's `approved_tlds` note, and returns
 * recent CZDS ingestion runs so the admin can see at a glance whether zone
 * downloads are healthy.
 *
 * Admin-only. Credentials come from `drop_source_settings.credentials`.
 * Never returned to the browser — only derived status flags.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";

const AUTH_URL = "https://account-api.icann.org/api/authenticate";
const REQUESTS_URL = "https://czds-api.icann.org/czds/requests/all";
const DOWNLOAD_LINKS_URL = "https://czds-api.icann.org/czds/downloads/links";

export type CzdsTldStatus = {
  tld: string;
  /** Raw status from CZDS (Approved / Pending / Denied / Revoked / Expired) or "not_requested". */
  status: string;
  /** Whether we currently have a working zone-file download link for this TLD. */
  downloadAvailable: boolean;
  /** Last time CZDS returned an approval/denial for this request, if known. */
  lastUpdated: string | null;
  /** CZDS approval expiration date (ISO), when available. */
  expiresAt: string | null;
  /** Days until expiry (negative if already expired), null if unknown. */
  daysUntilExpiry: number | null;
  /** Present in admin's `approved_tlds` note but not in the CZDS response. */
  listedButUnknown: boolean;
};

export type CzdsRunSummary = {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  fetched: number;
  newInserted: number;
  duplicatesSkipped: number;
  errorCount: number;
};

export type CzdsStatusResult = {
  configured: boolean;
  enabled: boolean;
  missing: string[];
  auth:
    | { ok: true; checkedAt: string }
    | { ok: false; checkedAt: string; error: string };
  approvedCount: number;
  pendingCount: number;
  deniedCount: number;
  downloadCount: number;
  tlds: CzdsTldStatus[];
  recentRuns: CzdsRunSummary[];
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  overallHealth: "ok" | "warning" | "error" | "not_configured";
  fetchedAt: string;
};

async function czdsAuthenticate(
  username: string,
  password: string,
): Promise<string> {
  const res = await fetch(AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `CZDS auth failed (${res.status}): ${body.slice(0, 200) || res.statusText}`,
    );
  }
  const json = (await res.json()) as { accessToken?: string; message?: string };
  if (!json.accessToken) {
    throw new Error(json.message ?? "CZDS auth returned no accessToken");
  }
  return json.accessToken;
}

type CzdsRequest = {
  tld?: string;
  status?: string;
  lastUpdated?: string;
  last_updated?: string;
  expireDate?: string;
  expired?: boolean;
};

function parseExpiry(row: CzdsRequest): {
  expiresAt: string | null;
  daysUntilExpiry: number | null;
} {
  const raw = row.expireDate;
  if (!raw) return { expiresAt: null, daysUntilExpiry: null };
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return { expiresAt: null, daysUntilExpiry: null };
  const days = Math.round((t - Date.now()) / 86_400_000);
  return { expiresAt: new Date(t).toISOString(), daysUntilExpiry: days };
}

async function fetchAllRequests(token: string): Promise<CzdsRequest[]> {
  const all: CzdsRequest[] = [];
  let pageNumber = 0;
  const pageSize = 100;
  // CZDS paginates; cap at 10 pages (1000 requests) as a safety guard.
  for (let i = 0; i < 10; i++) {
    const res = await fetch(REQUESTS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        filter: "",
        pagination: { size: pageSize, page: pageNumber },
        sort: { field: "LAST_UPDATED", direction: "desc" },
        status: "",
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `CZDS /requests/all failed (${res.status}): ${body.slice(0, 200) || res.statusText}`,
      );
    }
    const json = (await res.json()) as {
      requests?: CzdsRequest[];
      totalRequests?: number;
    };
    const rows = json.requests ?? [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    pageNumber++;
  }
  return all;
}

async function fetchDownloadLinks(token: string): Promise<string[]> {
  const res = await fetch(DOWNLOAD_LINKS_URL, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!res.ok) {
    // Non-fatal: if this fails we still surface the request-level view.
    return [];
  }
  const json = (await res.json()) as string[] | undefined;
  return Array.isArray(json) ? json : [];
}

function tldFromDownloadLink(link: string): string | null {
  // Links look like https://czds-api.icann.org/czds/downloads/<tld>.zone
  const m = /\/downloads\/([a-z0-9-]{2,63})\.zone/i.exec(link);
  return m ? m[1]!.toLowerCase() : null;
}

export const getCzdsStatus = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async (): Promise<CzdsStatusResult> => {
    const now = new Date().toISOString();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: settings, error: settingsErr } = await supabaseAdmin
      .from("drop_source_settings")
      .select("enabled, credentials")
      .eq("source", "czds")
      .maybeSingle();
    if (settingsErr) throw settingsErr;

    const creds = (settings?.credentials as Record<string, unknown> | null) ?? {};
    const { decryptSecret } = await import("@/lib/credential-crypto.server");
    const username = typeof creds.username === "string" ? creds.username : "";
    const password = (await decryptSecret(creds.password)) ?? "";
    const approvedTldsRaw =
      typeof creds.approved_tlds === "string" ? creds.approved_tlds : "";


    const missing: string[] = [];
    if (!username) missing.push("username");
    if (!password) missing.push("password");

    const listedTlds = approvedTldsRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[a-z0-9-]{2,63}$/.test(s));

    // Recent runs regardless of auth outcome.
    const { data: runsData } = await supabaseAdmin
      .from("drop_source_runs")
      .select(
        "id, status, started_at, finished_at, fetched, new_inserted, duplicates_skipped, errors",
      )
      .eq("source", "czds")
      .order("started_at", { ascending: false })
      .limit(10);

    const recentRuns: CzdsRunSummary[] = (runsData ?? []).map((r) => {
      const errs = r.errors as unknown;
      const errorCount = Array.isArray(errs) ? errs.length : errs ? 1 : 0;
      return {
        id: r.id,
        status: r.status,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        fetched: r.fetched ?? 0,
        newInserted: r.new_inserted ?? 0,
        duplicatesSkipped: r.duplicates_skipped ?? 0,
        errorCount,
      };
    });
    const lastSuccessAt =
      recentRuns.find((r) => r.status === "ok" || r.status === "partial")
        ?.finishedAt ?? null;
    const lastFailureAt =
      recentRuns.find((r) => r.status === "failed" || r.status === "error")
        ?.finishedAt ?? null;

    if (missing.length > 0) {
      return {
        configured: false,
        enabled: settings?.enabled ?? false,
        missing,
        auth: {
          ok: false,
          checkedAt: now,
          error: `Missing credentials: ${missing.join(", ")}`,
        },
        approvedCount: 0,
        pendingCount: 0,
        deniedCount: 0,
        downloadCount: 0,
        tlds: listedTlds.map((tld) => ({
          tld,
          status: "not_requested",
          downloadAvailable: false,
          lastUpdated: null,
          expiresAt: null,
          daysUntilExpiry: null,
          listedButUnknown: true,
        })),
        recentRuns,
        lastSuccessAt,
        lastFailureAt,
        overallHealth: "not_configured",
        fetchedAt: now,
      };
    }

    let token: string;
    try {
      token = await czdsAuthenticate(username, password);
    } catch (e) {
      return {
        configured: true,
        enabled: settings?.enabled ?? false,
        missing: [],
        auth: {
          ok: false,
          checkedAt: now,
          error: e instanceof Error ? e.message : String(e),
        },
        approvedCount: 0,
        pendingCount: 0,
        deniedCount: 0,
        downloadCount: 0,
        tlds: listedTlds.map((tld) => ({
          tld,
          status: "unknown",
          downloadAvailable: false,
          lastUpdated: null,
          expiresAt: null,
          daysUntilExpiry: null,
          listedButUnknown: true,
        })),
        recentRuns,
        lastSuccessAt,
        lastFailureAt,
        overallHealth: "error",
        fetchedAt: now,
      };
    }

    const [requestsSettled, linksSettled] = await Promise.allSettled([
      fetchAllRequests(token),
      fetchDownloadLinks(token),
    ]);

    const requests =
      requestsSettled.status === "fulfilled" ? requestsSettled.value : [];
    const links =
      linksSettled.status === "fulfilled" ? linksSettled.value : [];
    const downloadableTlds = new Set(
      links.map(tldFromDownloadLink).filter((t): t is string => !!t),
    );

    // Merge CZDS-reported requests with admin's listed TLDs.
    const byTld = new Map<string, CzdsTldStatus>();
    for (const req of requests) {
      const tld = (req.tld ?? "").toLowerCase();
      if (!tld) continue;
      const status = (req.status ?? "unknown").toString();
      const exp = parseExpiry(req);
      byTld.set(tld, {
        tld,
        status,
        downloadAvailable: downloadableTlds.has(tld),
        lastUpdated: req.lastUpdated ?? req.last_updated ?? null,
        expiresAt: exp.expiresAt,
        daysUntilExpiry: exp.daysUntilExpiry,
        listedButUnknown: false,
      });
    }
    for (const tld of listedTlds) {
      if (!byTld.has(tld)) {
        byTld.set(tld, {
          tld,
          status: "not_requested",
          downloadAvailable: downloadableTlds.has(tld),
          lastUpdated: null,
          expiresAt: null,
          daysUntilExpiry: null,
          listedButUnknown: true,
        });
      }
    }
    // Any download link the API reports but isn't in either list — add too.
    for (const tld of downloadableTlds) {
      if (!byTld.has(tld)) {
        byTld.set(tld, {
          tld,
          status: "Approved",
          downloadAvailable: true,
          lastUpdated: null,
          expiresAt: null,
          daysUntilExpiry: null,
          listedButUnknown: false,
        });
      }
    }

    const tlds = Array.from(byTld.values()).sort((a, b) =>
      a.tld.localeCompare(b.tld),
    );
    const approvedCount = tlds.filter(
      (t) => t.status.toLowerCase() === "approved",
    ).length;
    const pendingCount = tlds.filter(
      (t) => t.status.toLowerCase() === "pending",
    ).length;
    const deniedCount = tlds.filter((t) =>
      ["denied", "revoked", "expired"].includes(t.status.toLowerCase()),
    ).length;
    const downloadCount = tlds.filter((t) => t.downloadAvailable).length;

    let overallHealth: CzdsStatusResult["overallHealth"] = "ok";
    if (requestsSettled.status === "rejected") overallHealth = "error";
    else if (approvedCount === 0) overallHealth = "warning";
    else if (downloadCount < approvedCount) overallHealth = "warning";
    if (lastFailureAt && (!lastSuccessAt || lastFailureAt > lastSuccessAt)) {
      overallHealth = overallHealth === "ok" ? "warning" : overallHealth;
    }

    return {
      configured: true,
      enabled: settings?.enabled ?? false,
      missing: [],
      auth: { ok: true, checkedAt: now },
      approvedCount,
      pendingCount,
      deniedCount,
      downloadCount,
      tlds,
      recentRuns,
      lastSuccessAt,
      lastFailureAt,
      overallHealth,
      fetchedAt: now,
    };
  });
