// Server-only helpers used by both the admin server functions and the
// scheduled cron webhook (`/api/public/hooks/drops-takeover`) so both paths
// share a single implementation of the drops takeover activate/restore flow.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export const TAKEOVER_SNAPSHOT_KEY = "banner_drops_takeover_snapshot";
export const TAKEOVER_ACTIVE_KEY = "banner_drops_takeover_active";
export const TAKEOVER_SCHEDULE_KEY = "drops_takeover_schedule";
export const TAKEOVER_UNDO_KEY = "banner_drops_takeover_undo_until";
export const TAKEOVER_UNDO_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

type DB = SupabaseClient<Database>;

export async function runTakeoverActivate(
  supabase: DB,
  opts: {
    limit: number;
    duration_days: number;
    actor_id: string | null;
    source?: "manual" | "schedule";
  },
) {
  const source = opts.source ?? "manual";

  const { data: current, error: readErr } = await supabase
    .from("homepage_banner_slots")
    .select("*");
  if (readErr) throw readErr;

  const snapshotPayload = {
    snapshot_at: new Date().toISOString(),
    slots: current ?? [],
  };
  const { error: snapErr } = await supabase.from("platform_settings").upsert(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { key: TAKEOVER_SNAPSHOT_KEY, value: snapshotPayload as any, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
  if (snapErr) throw snapErr;

  const [{ data: drops, error: dropsErr }, dropsMod] = await Promise.all([
    supabase
      .from("dropped_domains")
      .select("id, domain, score, registrar, affiliate_override_url, is_premium, premium_price_usd")
      .eq("status", "approved")
      .eq("is_available", true)
      .order("score", { ascending: false })
      .order("seen_at", { ascending: false })
      .limit(opts.limit),
    import("./dropped-domains.functions"),
  ]);
  if (dropsErr) throw dropsErr;
  const { readAffiliates, buildRegisterUrl } = dropsMod;

  const { readDefaultRegistrar } = await import("./dropped-domains.server");
  const [affiliates, defaultRegistrar] = await Promise.all([
    readAffiliates(),
    readDefaultRegistrar(),
  ]);

  const { error: delErr } = await supabase
    .from("homepage_banner_slots")
    .delete()
    .not("id", "is", null);
  if (delErr) throw delErr;

  const now = new Date();
  const endsAt = new Date(now.getTime() + opts.duration_days * 86400_000);
  const rows = (drops ?? []).map((d, i) => {
    const registrar = (d.registrar ?? defaultRegistrar) as Parameters<typeof buildRegisterUrl>[1];
    const cta =
      (d.affiliate_override_url as string | null) ||
      buildRegisterUrl(d.domain as string, registrar, affiliates);
    return {
      domain: d.domain as string,
      label_price: d.is_premium && d.premium_price_usd ? Number(d.premium_price_usd) : null,
      currency: "USD",
      label_kind: "drop",
      cta_url: cta,
      starts_at: now.toISOString(),
      ends_at: endsAt.toISOString(),
      is_paid: false,
      // Mix it up: give the top ~40% a glow so takeover slots have visual variety
      // instead of every drop looking identical.
      glow: i < Math.max(1, Math.ceil((drops?.length ?? 0) * 0.4)),
      sort_order: i,
      source: "drop",
      color_source: "auto",
      duration_days: opts.duration_days,
      status: "active",
      created_by: opts.actor_id,
    };
  });
  if (rows.length > 0) {
    const { error: insErr } = await supabase
      .from("homepage_banner_slots")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .insert(rows as any);
    if (insErr) throw insErr;
  }

  const undoUntil = new Date(Date.now() + TAKEOVER_UNDO_WINDOW_MS).toISOString();
  const { error: flagErr } = await supabase.from("platform_settings").upsert(
    [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { key: TAKEOVER_ACTIVE_KEY, value: true as any, updated_at: new Date().toISOString() },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { key: TAKEOVER_UNDO_KEY, value: undoUntil as any, updated_at: new Date().toISOString() },
    ],
    { onConflict: "key" },
  );
  if (flagErr) throw flagErr;

  try {
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: "banner.drops_takeover.activate",
      actor_id: opts.actor_id,
      target_type: "homepage_banner_slots",
      details: {
        limit: opts.limit,
        duration_days: opts.duration_days,
        ends_at: endsAt.toISOString(),
        snapshot_count: (current ?? []).length,
        inserted: rows.length,
        source,
        inserted_domains: rows.map((r) => r.domain),
        snapshot_domains: (current ?? [])
          .map((s) => (s as { domain?: string | null }).domain ?? null)
          .filter(Boolean),
      },
    });
  } catch {}

  return {
    activated: true,
    inserted: rows.length,
    snapshot_count: (current ?? []).length,
    undo_until: undoUntil,
  };
}

export async function runTakeoverDeactivate(
  supabase: DB,
  opts: { actor_id: string | null; source?: "manual" | "schedule" | "undo" },
) {
  const source = opts.source ?? "manual";

  const { data: snapRow, error: readErr } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("key", TAKEOVER_SNAPSHOT_KEY)
    .maybeSingle();
  if (readErr) throw readErr;
  const snap = (snapRow?.value ?? null) as
    | { snapshot_at?: string; slots?: Array<Record<string, unknown>> }
    | null;
  if (!snap || !Array.isArray(snap.slots)) {
    throw new Error("No takeover snapshot found — nothing to restore.");
  }

  const { error: delErr } = await supabase
    .from("homepage_banner_slots")
    .delete()
    .not("id", "is", null);
  if (delErr) throw delErr;

  if (snap.slots.length > 0) {
    const { error: insErr } = await supabase
      .from("homepage_banner_slots")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .insert(snap.slots as any);
    if (insErr) throw insErr;
  }

  const { error: clrErr } = await supabase
    .from("platform_settings")
    .delete()
    .in("key", [TAKEOVER_ACTIVE_KEY, TAKEOVER_SNAPSHOT_KEY, TAKEOVER_UNDO_KEY]);
  if (clrErr) throw clrErr;

  try {
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: source === "undo" ? "banner.drops_takeover.undo" : "banner.drops_takeover.deactivate",
      actor_id: opts.actor_id,
      target_type: "homepage_banner_slots",
      details: {
        restored: snap.slots.length,
        snapshot_at: snap.snapshot_at ?? null,
        source,
        restored_domains: snap.slots
          .map((s) => (s as { domain?: string | null }).domain ?? null)
          .filter(Boolean),
      },
    });
  } catch {}

  return { deactivated: true, restored: snap.slots.length };
}
