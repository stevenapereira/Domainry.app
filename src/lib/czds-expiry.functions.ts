/**
 * CZDS approval expiration reminders.
 *
 * ICANN CZDS approvals expire (typically 1 year after grant). If we don't
 * request renewal before expiry, zone downloads stop and drops go stale.
 *
 * This module inspects current CZDS request statuses, finds Approved TLDs
 * whose `expireDate` is within a warning threshold, and creates in-app
 * notifications (kind = "czds_expiry") for every admin user, idempotent by
 * (tld, threshold, expires_at) so daily cron runs don't spam.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/require-admin";
import { getCzdsStatus, type CzdsTldStatus } from "@/lib/czds-status.functions";

/** Warning thresholds in days. Fired once per (tld, threshold, expiresAt). */
export const CZDS_EXPIRY_THRESHOLDS = [30, 14, 7, 1] as const;
export type CzdsExpiryThreshold = (typeof CZDS_EXPIRY_THRESHOLDS)[number];

export type CzdsExpiryFinding = {
  tld: string;
  status: string;
  expiresAt: string;
  daysUntilExpiry: number;
  threshold: CzdsExpiryThreshold;
  /** True when this reminder was newly written this run. */
  notified: boolean;
  /** True when a matching reminder already existed. */
  alreadyNotified: boolean;
};

export type CzdsExpiryResult = {
  ranAt: string;
  checkedTlds: number;
  findings: CzdsExpiryFinding[];
  notificationsCreated: number;
  adminsNotified: number;
  skippedReason: string | null;
};

function pickThreshold(days: number): CzdsExpiryThreshold | null {
  // Choose the tightest threshold met so we escalate as expiry approaches.
  const sorted = [...CZDS_EXPIRY_THRESHOLDS].sort((a, b) => a - b);
  for (const t of sorted) if (days <= t) return t;
  return null;
}

function buildTitle(tld: string, days: number): string {
  if (days <= 0) return `CZDS approval for .${tld} has expired`;
  if (days === 1) return `CZDS approval for .${tld} expires tomorrow`;
  return `CZDS approval for .${tld} expires in ${days} days`;
}

function buildBody(tld: string, expiresAt: string): string {
  const when = new Date(expiresAt).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return `Renew or re-request .${tld} zone access in the ICANN CZDS portal before ${when} to keep the daily zone-file import working. After renewal, verify status in Admin › CZDS Status.`;
}

/**
 * Core logic — safe to call from admin server fns and the cron hook.
 * Requires no auth middleware itself; the callers gate access.
 */
export async function runCzdsExpiryCheckCore(): Promise<CzdsExpiryResult> {
  const ranAt = new Date().toISOString();
  const { supabaseAdmin } = await import(
    "@/integrations/supabase/client.server"
  );

  const status = await getCzdsStatus();
  if (!status.configured || !status.auth.ok) {
    return {
      ranAt,
      checkedTlds: 0,
      findings: [],
      notificationsCreated: 0,
      adminsNotified: 0,
      skippedReason: status.configured
        ? "CZDS auth failed — cannot read expiry dates."
        : "CZDS credentials not configured.",
    };
  }

  const candidates: {
    tld: CzdsTldStatus;
    threshold: CzdsExpiryThreshold;
  }[] = [];
  for (const t of status.tlds) {
    if (t.status.toLowerCase() !== "approved") continue;
    if (t.expiresAt == null || t.daysUntilExpiry == null) continue;
    const threshold = pickThreshold(t.daysUntilExpiry);
    if (threshold == null) continue;
    candidates.push({ tld: t, threshold });
  }

  if (candidates.length === 0) {
    return {
      ranAt,
      checkedTlds: status.tlds.length,
      findings: [],
      notificationsCreated: 0,
      adminsNotified: 0,
      skippedReason: null,
    };
  }

  // Fetch admin user ids.
  const { data: admins, error: adminsErr } = await supabaseAdmin
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin");
  if (adminsErr) throw adminsErr;
  const adminIds = Array.from(
    new Set((admins ?? []).map((r) => r.user_id).filter((v): v is string => !!v)),
  );

  if (adminIds.length === 0) {
    return {
      ranAt,
      checkedTlds: status.tlds.length,
      findings: candidates.map((c) => ({
        tld: c.tld.tld,
        status: c.tld.status,
        expiresAt: c.tld.expiresAt!,
        daysUntilExpiry: c.tld.daysUntilExpiry!,
        threshold: c.threshold,
        notified: false,
        alreadyNotified: false,
      })),
      notificationsCreated: 0,
      adminsNotified: 0,
      skippedReason: "No admins to notify.",
    };
  }

  // Load recent czds_expiry notifications to dedupe per (tld, threshold, expiresAt).
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const { data: existing, error: existingErr } = await supabaseAdmin
    .from("user_notifications")
    .select("user_id, metadata, created_at")
    .eq("kind", "czds_expiry")
    .gte("created_at", since);
  if (existingErr) throw existingErr;

  const alreadyKey = new Set<string>();
  for (const row of existing ?? []) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const tld = typeof meta.tld === "string" ? meta.tld : "";
    const threshold =
      typeof meta.threshold === "number" ? meta.threshold : Number(meta.threshold);
    const expires = typeof meta.expires_at === "string" ? meta.expires_at : "";
    if (!tld || !threshold || !expires) continue;
    alreadyKey.add(`${row.user_id}|${tld}|${threshold}|${expires}`);
  }

  const inserts: Array<{
    user_id: string;
    kind: string;
    title: string;
    body: string;
    link: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    metadata: any;
  }> = [];
  const findings: CzdsExpiryFinding[] = [];

  for (const { tld, threshold } of candidates) {
    const expiresAt = tld.expiresAt!;
    const days = tld.daysUntilExpiry!;
    let inserted = 0;
    for (const uid of adminIds) {
      const key = `${uid}|${tld.tld}|${threshold}|${expiresAt}`;
      if (alreadyKey.has(key)) continue;
      inserts.push({
        user_id: uid,
        kind: "czds_expiry",
        title: buildTitle(tld.tld, days),
        body: buildBody(tld.tld, expiresAt),
        link: "/admin/czds-status",
        metadata: {
          tld: tld.tld,
          threshold,
          expires_at: expiresAt,
          days_until_expiry: days,
          status: tld.status,
        },
      });
      alreadyKey.add(key);
      inserted++;
    }
    findings.push({
      tld: tld.tld,
      status: tld.status,
      expiresAt,
      daysUntilExpiry: days,
      threshold,
      notified: inserted > 0,
      alreadyNotified: inserted === 0,
    });
  }

  let notificationsCreated = 0;
  if (inserts.length > 0) {
    const { error: insErr, count } = await supabaseAdmin
      .from("user_notifications")
      .insert(inserts, { count: "exact" });
    if (insErr) throw insErr;
    notificationsCreated = count ?? inserts.length;
  }

  return {
    ranAt,
    checkedTlds: status.tlds.length,
    findings,
    notificationsCreated,
    adminsNotified: adminIds.length,
    skippedReason: null,
  };
}

/** Admin-triggered manual check with the same idempotent semantics as cron. */
export const runCzdsExpiryCheckNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async (): Promise<CzdsExpiryResult> => runCzdsExpiryCheckCore());

/** Admin panel data: upcoming expirations pulled from live CZDS status. */
export const getCzdsExpiryOverview = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => {
    const status = await getCzdsStatus();
    const upcoming = status.tlds
      .filter(
        (t) =>
          t.status.toLowerCase() === "approved" &&
          t.expiresAt != null &&
          t.daysUntilExpiry != null,
      )
      .sort((a, b) => (a.daysUntilExpiry ?? 0) - (b.daysUntilExpiry ?? 0));
    return {
      configured: status.configured,
      authOk: status.auth.ok,
      thresholds: [...CZDS_EXPIRY_THRESHOLDS],
      tlds: upcoming.map((t) => ({
        tld: t.tld,
        status: t.status,
        expiresAt: t.expiresAt!,
        daysUntilExpiry: t.daysUntilExpiry!,
      })),
    };
  });
