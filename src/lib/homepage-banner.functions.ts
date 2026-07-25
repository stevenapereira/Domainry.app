import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";
import { bannerStatusSchema } from "@/lib/banner-status";
export { BANNER_STATUSES, type BannerStatus } from "@/lib/banner-status";

export type BannerSlot = {
  id: string;
  domain: string;
  label_price: number | null;
  currency: string | null;
  label_kind: string | null;
  cta_url: string | null;
  starts_at: string;
  ends_at: string;
  is_paid: boolean;
  glow: boolean;
  sort_order: number;
  source: string;
  logo_url: string | null;
  brand_color: string | null;
  color_source: "auto" | "custom";
  duration_days: number | null;
  status: string;
  created_by?: string | null;
  listing_id?: string | null;
  account_name?: string | null;
  account_number?: string | null;
};


export type RotationMode = "strict" | "best_value" | "paid_first";

export type BannerSettings = {
  style_variant: "ticker" | "marquee" | "split" | "stack";
  disabled_paths: string[];
  rotation_mode: RotationMode;
  paid_weight: number; // 1-10 airtime multiplier for paid slots in best_value
  free_min_share: number; // 0-1 minimum share reserved for free slots in best_value
  auto_rotate: boolean; // when true, TopBanner cycles through all styles hourly
  glow_intensity: number; // 0.25-2.0 multiplier applied to banner glow radii
};

const STYLE_VARIANTS = ["ticker", "marquee", "split", "stack"] as const;
const ROTATION_MODES = ["strict", "best_value", "paid_first"] as const;
const DEFAULT_DISABLED_PATHS = ["/admin", "/checkout", "/auth", "/reset-password"];
const SETTING_KEYS = [
  "banner_style_variant",
  "banner_disabled_paths",
  "banner_rotation_mode",
  "banner_paid_weight",
  "banner_free_min_share",
  "banner_auto_rotate",
  "banner_glow_intensity",
];


function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseSettings(rows: Array<{ key: string; value: unknown }> | null): BannerSettings {
  const map = new Map((rows ?? []).map((r) => [r.key, r.value]));
  const styleRaw = map.get("banner_style_variant");
  const pathsRaw = map.get("banner_disabled_paths");
  const rotRaw = map.get("banner_rotation_mode");
  return {
    style_variant: (STYLE_VARIANTS as readonly string[]).includes(styleRaw as string)
      ? (styleRaw as BannerSettings["style_variant"])
      : "ticker",
    disabled_paths: Array.isArray(pathsRaw)
      ? (pathsRaw as unknown[]).filter((v): v is string => typeof v === "string")
      : DEFAULT_DISABLED_PATHS,
    rotation_mode: (ROTATION_MODES as readonly string[]).includes(rotRaw as string)
      ? (rotRaw as RotationMode)
      : "strict",
    paid_weight: clampNum(map.get("banner_paid_weight"), 1, 10, 3),
    free_min_share: clampNum(map.get("banner_free_min_share"), 0, 1, 0.25),
    auto_rotate: map.get("banner_auto_rotate") === true,
    glow_intensity: clampNum(map.get("banner_glow_intensity"), 0.25, 2, 1),
  };
}


function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

/** Public read: rotating banner slots active right now. */
export const listActiveBannerSlots = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ slots: BannerSlot[]; settings: BannerSettings; enabled: boolean }> => {
    const sb = publicClient();
    try {
      const [slotsRes, settingsRes, flagRes] = await Promise.all([
        sb
          .from("homepage_banner_slots")
          .select(
            "id, domain, label_price, currency, label_kind, cta_url, starts_at, ends_at, is_paid, glow, sort_order, source, logo_url, brand_color, color_source, duration_days, status",
          )
          .lte("starts_at", new Date().toISOString())
          .gte("ends_at", new Date().toISOString())
          .eq("status", "active")
          .order("sort_order", { ascending: true })
          .order("is_paid", { ascending: false })
          .limit(24),
        sb.from("platform_settings").select("key, value").in("key", SETTING_KEYS),
        sb.from("feature_flags").select("enabled").eq("key", "banner_enabled").maybeSingle(),
      ]);
      const slots = (slotsRes.data ?? []) as BannerSlot[];
      const settings = parseSettings(settingsRes.data as Array<{ key: string; value: unknown }> | null);
      const enabled = flagRes.data?.enabled ?? true;
      return { slots, settings, enabled };
    } catch {
      return {
        slots: [],
        settings: parseSettings(null),
        enabled: false,
      };
    }
  },
);

// ---- Admin ----

export const adminListBannerSlots = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<BannerSlot[]> => {
    const { data, error } = await context.supabase
      .from("homepage_banner_slots")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []) as BannerSlot[];
  });

const slotInput = z.object({
  id: z.string().uuid().optional(),
  domain: z.string().min(1).max(253),
  label_price: z.number().nullable().optional(),
  currency: z.string().max(8).nullable().optional(),
  label_kind: z.enum(["buy", "bid", "rent", "drop"]).nullable().optional(),
  cta_url: z.string().max(2048).nullable().optional(),
  starts_at: z.string(),
  ends_at: z.string(),
  is_paid: z.boolean().default(false),
  glow: z.boolean().default(true),
  sort_order: z.number().int().default(0),
  source: z.enum(["listing", "drop", "manual"]).default("manual"),
  logo_url: z.string().max(2048).nullable().optional(),
  brand_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB hex color")
    .nullable()
    .optional(),
  color_source: z.enum(["auto", "custom"]).default("auto"),
  duration_days: z.number().int().positive().nullable().optional(),
  status: bannerStatusSchema,
  listing_id: z.string().uuid().nullable().optional(),
  account_name: z.string().max(120).nullable().optional(),
  account_number: z.string().max(64).nullable().optional(),
});


export const adminUpsertBannerSlot = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => {
    const parsed = slotInput.safeParse(d);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const field = first?.path.join(".") || "input";
      throw new Error(`Invalid banner slot (${field}): ${first?.message ?? "validation failed"}`);
    }
    return parsed.data;
  })
  .handler(async ({ data, context }) => {
    const payload = { ...data, updated_at: new Date().toISOString() };
    if (data.id) {
      const { error } = await context.supabase
        .from("homepage_banner_slots")
        .update(payload)
        .eq("id", data.id);
      if (error) throw error;
      return { id: data.id };
    }
    const { data: row, error } = await context.supabase
      .from("homepage_banner_slots")
      .insert({ ...payload, created_by: context.userId })
      .select("id")
      .single();
    if (error) throw error;
    return { id: row!.id as string };
  });

export const adminDeleteBannerSlot = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("homepage_banner_slots").delete().eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

/** Admin — publish a slot immediately: starts_at=now, status=active, ends_at preserves original duration from now. */
export const adminPublishBannerSlotNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: prev, error: readErr } = await context.supabase
      .from("homepage_banner_slots")
      .select("id, starts_at, ends_at, duration_days")
      .eq("id", data.id)
      .single();
    if (readErr) throw readErr;
    if (!prev) throw new Error("Slot not found");

    const now = new Date();
    const prevStart = new Date(prev.starts_at as string).getTime();
    const prevEnd = new Date(prev.ends_at as string).getTime();
    const durationMs =
      Number.isFinite(prevEnd - prevStart) && prevEnd > prevStart
        ? prevEnd - prevStart
        : (prev.duration_days ?? 7) * 86400_000;
    const newEnds = new Date(now.getTime() + durationMs);

    const { error } = await context.supabase
      .from("homepage_banner_slots")
      .update({
        starts_at: now.toISOString(),
        ends_at: newEnds.toISOString(),
        status: "active",
        updated_at: now.toISOString(),
      })
      .eq("id", data.id);
    if (error) throw error;
    return { id: data.id, starts_at: now.toISOString(), ends_at: newEnds.toISOString() };
  });

/** Admin — publish every non-active / scheduled-future slot immediately. */
export const PUBLISH_ALL_UNDO_KEY = "banner_publish_all_undo";
export const PUBLISH_ALL_UNDO_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

export const adminPublishAllBannerSlotsNow = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const nowIso = new Date().toISOString();
    const { data: rows, error: readErr } = await context.supabase
      .from("homepage_banner_slots")
      .select("id, starts_at, ends_at, duration_days, status");
    if (readErr) throw readErr;

    const targets = (rows ?? []).filter(
      (r) => r.status !== "active" || new Date(r.starts_at as string).getTime() > Date.now(),
    );
    if (targets.length === 0) return { updated: 0, undo_until: null as string | null };

    const now = new Date();
    const snapshot = targets.map((prev) => ({
      id: prev.id as string,
      starts_at: prev.starts_at as string,
      ends_at: prev.ends_at as string,
      status: prev.status as string,
    }));
    const updates = targets.map((prev) => {
      const prevStart = new Date(prev.starts_at as string).getTime();
      const prevEnd = new Date(prev.ends_at as string).getTime();
      const durationMs =
        Number.isFinite(prevEnd - prevStart) && prevEnd > prevStart
          ? prevEnd - prevStart
          : (prev.duration_days ?? 7) * 86400_000;
      const newEnds = new Date(now.getTime() + durationMs);
      return context.supabase
        .from("homepage_banner_slots")
        .update({
          starts_at: now.toISOString(),
          ends_at: newEnds.toISOString(),
          status: "active",
          updated_at: nowIso,
        })
        .eq("id", prev.id as string);
    });
    const results = await Promise.all(updates);
    const firstErr = results.find((r) => r.error)?.error;
    if (firstErr) throw firstErr;

    const undoUntil = new Date(Date.now() + PUBLISH_ALL_UNDO_WINDOW_MS).toISOString();
    await context.supabase.from("platform_settings").upsert(
      {
        key: PUBLISH_ALL_UNDO_KEY,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        value: { snapshot, undo_until: undoUntil, created_at: nowIso } as any,
        updated_at: nowIso,
      },
      { onConflict: "key" },
    );

    return { updated: targets.length, undo_until: undoUntil };
  });

/** Admin — read the last "Publish all" undo snapshot, if still in-window. */
export const adminGetPublishAllUndoState = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", PUBLISH_ALL_UNDO_KEY)
      .maybeSingle();
    if (error) throw error;
    const v = (data?.value ?? null) as
      | { snapshot?: Array<{ id: string; starts_at: string; ends_at: string; status: string }>; undo_until?: string }
      | null;
    if (!v?.undo_until || !Array.isArray(v.snapshot)) return { undo_until: null as string | null, count: 0 };
    if (new Date(v.undo_until).getTime() <= Date.now()) return { undo_until: null as string | null, count: 0 };
    return { undo_until: v.undo_until, count: v.snapshot.length };
  });

/** Admin — revert a recent "Publish all" using the stored snapshot. */
export const adminUndoPublishAllBannerSlots = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const { data: row, error: readErr } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", PUBLISH_ALL_UNDO_KEY)
      .maybeSingle();
    if (readErr) throw readErr;
    const v = (row?.value ?? null) as
      | { snapshot?: Array<{ id: string; starts_at: string; ends_at: string; status: string }>; undo_until?: string }
      | null;
    if (!v?.snapshot || !Array.isArray(v.snapshot)) {
      throw new Error("Nothing to undo — no snapshot found.");
    }
    if (!v.undo_until || new Date(v.undo_until).getTime() <= Date.now()) {
      throw new Error("Undo window has expired.");
    }

    const nowIso = new Date().toISOString();
    const results = await Promise.all(
      v.snapshot.map((prev) =>
        context.supabase
          .from("homepage_banner_slots")
          .update({
            starts_at: prev.starts_at,
            ends_at: prev.ends_at,
            status: prev.status,
            updated_at: nowIso,
          })
          .eq("id", prev.id),
      ),
    );
    const firstErr = results.find((r) => r.error)?.error;
    if (firstErr) throw firstErr;

    await context.supabase.from("platform_settings").delete().eq("key", PUBLISH_ALL_UNDO_KEY);
    return { restored: v.snapshot.length };
  });


// ---- Paid slot audit trail (extend / shorten / delete) ----

export type PaidSlotAuditEntry = {
  id: string;
  slot_id: string | null;
  domain: string;
  action: "extend" | "shorten" | "delete";
  actor_id: string | null;
  days_changed: number | null;
  previous_ends_at: string | null;
  new_ends_at: string | null;
  starts_at: string | null;
  label_price: number | null;
  currency: string | null;
  note: string | null;
  created_at: string;
};

/** Admin — adjust a paid slot's ends_at by +/- N days and log the change. */
export const adminAdjustPaidSlotEnd = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        new_ends_at: z.string(),
        days_changed: z.number().int(),
        note: z.string().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: prev, error: readErr } = await context.supabase
      .from("homepage_banner_slots")
      .select("id, domain, is_paid, starts_at, ends_at, label_price, currency")
      .eq("id", data.id)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!prev) throw new Error("Slot not found");
    if (!prev.is_paid) throw new Error("Not a paid slot");

    // Overlap guard — server-side backstop for the client check.
    const proposedStart = new Date(prev.starts_at as string).getTime();
    const proposedEnd = new Date(data.new_ends_at).getTime();
    const { data: siblings } = await context.supabase
      .from("homepage_banner_slots")
      .select("id, domain, starts_at, ends_at, is_paid")
      .eq("is_paid", true)
      .neq("id", data.id);
    const clash = (siblings ?? []).find((s) => {
      if (s.domain.toLowerCase() !== (prev.domain as string).toLowerCase()) return false;
      const bStart = new Date(s.starts_at as string).getTime();
      const bEnd = new Date(s.ends_at as string).getTime();
      return proposedStart <= bEnd && bStart <= proposedEnd;
    });
    if (clash) {
      throw new Error(
        `Would overlap another paid slot for ${prev.domain} (${new Date(clash.starts_at as string).toISOString().slice(0, 10)} → ${new Date(clash.ends_at as string).toISOString().slice(0, 10)}).`,
      );
    }

    const { error: updErr } = await context.supabase
      .from("homepage_banner_slots")
      .update({ ends_at: data.new_ends_at, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    if (updErr) throw updErr;

    try {
      await context.supabase.from("banner_paid_slot_audit").insert({
        slot_id: data.id,
        domain: prev.domain,
        action: data.days_changed >= 0 ? "extend" : "shorten",
        actor_id: context.userId,
        days_changed: data.days_changed,
        previous_ends_at: prev.ends_at,
        new_ends_at: data.new_ends_at,
        starts_at: prev.starts_at,
        label_price: prev.label_price,
        currency: prev.currency,
        note: data.note ?? null,
      });
    } catch {
      /* audit best-effort */
    }
    return { ok: true as const };
  });

/** Admin — delete a paid slot and record the removal (including days forfeited). */
export const adminDeletePaidSlotAudited = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), note: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: prev } = await context.supabase
      .from("homepage_banner_slots")
      .select("id, domain, is_paid, starts_at, ends_at, label_price, currency")
      .eq("id", data.id)
      .maybeSingle();
    if (!prev) throw new Error("Slot not found");

    const forfeitedDays = Math.max(
      0,
      Math.ceil((new Date(prev.ends_at as string).getTime() - Date.now()) / 86_400_000),
    );

    const { error } = await context.supabase
      .from("homepage_banner_slots")
      .delete()
      .eq("id", data.id);
    if (error) throw error;

    try {
      await context.supabase.from("banner_paid_slot_audit").insert({
        slot_id: data.id,
        domain: prev.domain,
        action: "delete",
        actor_id: context.userId,
        days_changed: -forfeitedDays,
        previous_ends_at: prev.ends_at,
        new_ends_at: null,
        starts_at: prev.starts_at,
        label_price: prev.label_price,
        currency: prev.currency,
        note: data.note ?? null,
      });
    } catch {
      /* audit best-effort */
    }
    return { ok: true as const, forfeited_days: forfeitedDays };
  });

/** Admin — list audit entries, newest first, optionally scoped to one slot. */
export const adminListPaidSlotAudit = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        slot_id: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<PaidSlotAuditEntry[]> => {
    let q = context.supabase
      .from("banner_paid_slot_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.slot_id) q = q.eq("slot_id", data.slot_id);
    const { data: rows, error } = await q;
    if (error) throw error;
    return (rows ?? []) as unknown as PaidSlotAuditEntry[];
  });


export const adminGetBannerSettings = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<BannerSettings> => {
    const { data } = await context.supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", SETTING_KEYS);
    return parseSettings(data as Array<{ key: string; value: unknown }> | null);
  });

export const adminSetBannerSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        style_variant: z.enum(STYLE_VARIANTS),
        disabled_paths: z.array(z.string().min(1).max(256)).max(50),
        rotation_mode: z.enum(ROTATION_MODES).default("strict"),
        paid_weight: z.number().min(1).max(10).default(3),
        free_min_share: z.number().min(0).max(1).default(0.25),
        auto_rotate: z.boolean().default(false),
        glow_intensity: z.number().min(0.25).max(2).default(1),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    // Snapshot previous settings for the audit log before overwriting.
    const { data: prevRows } = await context.supabase
      .from("platform_settings")
      .select("key, value")
      .in("key", SETTING_KEYS);
    const previous_settings = parseSettings(
      prevRows as Array<{ key: string; value: unknown }> | null,
    );

    const rows: Array<{ key: string; value: unknown }> = [
      { key: "banner_style_variant", value: data.style_variant },
      { key: "banner_disabled_paths", value: data.disabled_paths },
      { key: "banner_rotation_mode", value: data.rotation_mode },
      { key: "banner_paid_weight", value: data.paid_weight },
      { key: "banner_free_min_share", value: data.free_min_share },
      { key: "banner_auto_rotate", value: data.auto_rotate },
      { key: "banner_glow_intensity", value: data.glow_intensity },
    ];

    for (const r of rows) {
      const { error } = await context.supabase
        .from("platform_settings")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .upsert({ key: r.key, value: r.value as any, updated_at: new Date().toISOString() }, { onConflict: "key" });
      if (error) throw error;
    }

    // Record rules_change audit entry. Non-fatal — settings save still succeeds.
    try {
      await context.supabase.from("banner_rotation_audit").insert({
        kind: "rules_change",
        actor_id: context.userId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        settings: data as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        previous_settings: previous_settings as any,
      });
    } catch {
      /* audit is best-effort */
    }

    return { ok: true };
  });

/**
 * Apply rotation rules to a list of active slots. Pure function so it can be
 * called client-side (banner) or in tests without any DB access.
 *
 * - strict:      preserve start/end order from DB (sort_order asc, paid first).
 * - paid_first:  all paid slots first, then free — otherwise stable.
 * - best_value:  weighted interleave. Paid slots get `paid_weight` copies,
 *                free slots get `max(1, round(paid_weight * free_min_share))`
 *                copies, then interleaved round-robin so paid and free
 *                alternate rather than clumping.
 */
export type RotationFallback = {
  applied: boolean;
  effective_mode: RotationMode;
  reason:
    | "none"
    | "no_slots"
    | "no_paid_slots"
    | "no_free_slots"
    | "free_share_too_low"
    | "single_slot";
  message: string;
};

// Minimum unique items we want on-screen before we consider the rotation "healthy".
const MIN_HEALTHY_UNIQUES = 3;

export function describeRotationFallback(
  slots: BannerSlot[],
  settings: BannerSettings,
): RotationFallback {
  if (!slots.length) {
    return {
      applied: true,
      effective_mode: settings.rotation_mode,
      reason: "no_slots",
      message: "No active slots — banner is hidden until a slot is scheduled or activated.",
    };
  }
  if (slots.length === 1) {
    return {
      applied: true,
      effective_mode: "strict",
      reason: "single_slot",
      message: "Only one active slot — rotation rules are skipped and the single slot loops.",
    };
  }
  const paid = slots.filter((s) => s.is_paid);
  const free = slots.filter((s) => !s.is_paid);
  if (settings.rotation_mode !== "strict" && paid.length === 0) {
    return {
      applied: true,
      effective_mode: "strict",
      reason: "no_paid_slots",
      message:
        "No paid slots are active — falling back to Strict order so free slots still rotate fairly.",
    };
  }
  if (settings.rotation_mode === "best_value" && free.length === 0) {
    return {
      applied: true,
      effective_mode: "paid_first",
      reason: "no_free_slots",
      message:
        "No free slots are active — Best value has nothing to interleave, so paid slots rotate in order.",
    };
  }
  if (
    settings.rotation_mode === "best_value" &&
    free.length > 0 &&
    settings.free_min_share === 0 &&
    settings.paid_weight >= 5
  ) {
    return {
      applied: true,
      effective_mode: "best_value",
      reason: "free_share_too_low",
      message:
        "Free share is 0% but each free slot is still guaranteed at least one appearance so nothing gets starved.",
    };
  }
  return {
    applied: false,
    effective_mode: settings.rotation_mode,
    reason: "none",
    message: "Rotation is running with the selected rules — no fallback needed.",
  };
}

export function applyRotationRules(slots: BannerSlot[], settings: BannerSettings): BannerSlot[] {
  if (!slots.length) return slots;
  if (slots.length === 1) return slots; // fallback: nothing to rotate

  const paid = slots.filter((s) => s.is_paid);
  const free = slots.filter((s) => !s.is_paid);

  // Fallback: mode explicitly needs paid slots, but none exist → use strict order.
  if (settings.rotation_mode !== "strict" && paid.length === 0) {
    return slots;
  }

  if (settings.rotation_mode === "strict") return slots;

  if (settings.rotation_mode === "paid_first") {
    return [...paid, ...free];
  }

  // best_value — if no free slots to interleave, just rotate paid in order.
  if (free.length === 0) return paid;

  const paidCopies = Math.max(1, Math.round(settings.paid_weight));
  // Guarantee at least one appearance per free slot even when free_min_share is 0.
  const freeCopies = Math.max(1, Math.round(settings.paid_weight * settings.free_min_share));
  const paidQueue: BannerSlot[] = [];
  const freeQueue: BannerSlot[] = [];
  for (const s of paid) for (let i = 0; i < paidCopies; i++) paidQueue.push(s);
  for (const s of free) for (let i = 0; i < freeCopies; i++) freeQueue.push(s);

  const out: BannerSlot[] = [];
  let pi = 0;
  let fi = 0;
  const total = paidQueue.length + freeQueue.length;
  const paidRatio = paidQueue.length && freeQueue.length
    ? paidQueue.length / freeQueue.length
    : Infinity;
  let paidCredit = 0;
  while (out.length < total) {
    paidCredit += paidRatio;
    while (paidCredit >= 1 && pi < paidQueue.length) {
      const cand = paidQueue[pi++];
      if (out[out.length - 1]?.id !== cand.id) out.push(cand);
      else if (pi < paidQueue.length) out.push(paidQueue[pi++]);
      else out.push(cand);
      paidCredit -= 1;
    }
    if (fi < freeQueue.length) {
      const cand = freeQueue[fi++];
      if (out[out.length - 1]?.id !== cand.id) out.push(cand);
      else if (fi < freeQueue.length) out.push(freeQueue[fi++]);
      else out.push(cand);
    } else if (pi >= paidQueue.length) {
      break;
    }
  }

  // Final fallback: if de-dupe collapsed to too few uniques, top up from the
  // original slot list so the banner never looks bare.
  const uniqueIds = new Set(out.map((s) => s.id));
  if (uniqueIds.size < Math.min(MIN_HEALTHY_UNIQUES, slots.length)) {
    for (const s of slots) {
      if (!uniqueIds.has(s.id)) {
        out.push(s);
        uniqueIds.add(s.id);
      }
    }
  }

  return out.slice(0, 48);
}

// ---- Rotation audit log ----

export type BannerRotationAuditEntry = {
  id: string;
  kind: "rules_change" | "rotation_snapshot";
  actor_id: string | null;
  settings: BannerSettings;
  previous_settings: BannerSettings | null;
  eligible: Array<{ id: string; domain: string; is_paid: boolean }>;
  rotation: Array<{ id: string; domain: string; is_paid: boolean }>;
  fallback: RotationFallback | null;
  note: string | null;
  created_at: string;
};

/** Admin — take a rotation snapshot capturing eligible set, ordered rotation,
 * mode, weights, and which fallback (if any) applied. */
export const adminSnapshotRotation = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ note: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const [slotsRes, settingsRes] = await Promise.all([
      context.supabase
        .from("homepage_banner_slots")
        .select(
          "id, domain, label_price, currency, label_kind, cta_url, starts_at, ends_at, is_paid, glow, sort_order, source, logo_url, brand_color, color_source, duration_days, status",
        )
        .lte("starts_at", new Date().toISOString())
        .gte("ends_at", new Date().toISOString())
        .eq("status", "active")
        .order("sort_order", { ascending: true })
        .order("is_paid", { ascending: false })
        .limit(48),
      context.supabase.from("platform_settings").select("key, value").in("key", SETTING_KEYS),
    ]);
    const eligible = (slotsRes.data ?? []) as BannerSlot[];
    const settings = parseSettings(
      settingsRes.data as Array<{ key: string; value: unknown }> | null,
    );
    const rotation = applyRotationRules(eligible, settings);
    const fallback = describeRotationFallback(eligible, settings);
    const compact = (arr: BannerSlot[]) =>
      arr.map((s) => ({ id: s.id, domain: s.domain, is_paid: s.is_paid }));

    const { data: row, error } = await context.supabase
      .from("banner_rotation_audit")
      .insert({
        kind: "rotation_snapshot",
        actor_id: context.userId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        settings: settings as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        eligible: compact(eligible) as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rotation: compact(rotation) as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fallback: fallback as any,
        note: data.note ?? null,
      })
      .select("id")
      .single();
    if (error) throw error;
    return { id: row!.id as string };
  });

/** Admin — list audit entries newest-first. */
export const adminListRotationAudit = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(200).default(50),
        kind: z.enum(["rules_change", "rotation_snapshot", "all"]).default("all"),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<BannerRotationAuditEntry[]> => {
    let q = context.supabase
      .from("banner_rotation_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.kind !== "all") q = q.eq("kind", data.kind);
    const { data: rows, error } = await q;
    if (error) throw error;
    return (rows ?? []) as unknown as BannerRotationAuditEntry[];
  });


// -----------------------------------------------------------------------------
// Simulator presets — save/reload named scenarios for the rotation simulator
// so admins can compare Strict vs Paid first vs Best value over time. Stored
// per-user in banner_simulator_presets; RLS scopes access to the owner.
// -----------------------------------------------------------------------------

export type SimulatorPresetPayload = {
  paidWeight: number;
  freeMinShare: number;
  maxLoops: number;
  dwellSeconds: number;
  rangeFrom: string | null;
  rangeTo: string | null;
  includePaused: boolean;
  includeExpired: boolean;
  domainFilterMode: "include" | "exclude";
  domainFilterText: string;
};

export type SimulatorPreset = {
  id: string;
  name: string;
  payload: SimulatorPresetPayload;
  created_at: string;
  updated_at: string;
};

const presetPayloadSchema = z.object({
  paidWeight: z.number().min(1).max(10),
  freeMinShare: z.number().min(0).max(1),
  maxLoops: z.number().int().min(1).max(200),
  dwellSeconds: z.number().int().min(1).max(120),
  rangeFrom: z.string().nullable(),
  rangeTo: z.string().nullable(),
  includePaused: z.boolean(),
  includeExpired: z.boolean(),
  domainFilterMode: z.enum(["include", "exclude"]),
  domainFilterText: z.string().max(2000),
});

export const adminListSimulatorPresets = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<SimulatorPreset[]> => {
    const { data, error } = await context.supabase
      .from("banner_simulator_presets")
      .select("id, name, payload, created_at, updated_at")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return (data ?? []) as unknown as SimulatorPreset[];
  });

export const adminSaveSimulatorPreset = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({ name: z.string().trim().min(1).max(80), payload: presetPayloadSchema })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<SimulatorPreset> => {
    const { data: row, error } = await context.supabase
      .from("banner_simulator_presets")
      .upsert(
        {
          user_id: context.userId,
          name: data.name,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          payload: data.payload as any,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,name" },
      )
      .select("id, name, payload, created_at, updated_at")
      .single();
    if (error) throw error;
    return row as unknown as SimulatorPreset;
  });

export const adminDeleteSimulatorPreset = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("banner_simulator_presets")
      .delete()
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true as const };
  });

// ---- Slot analytics: metrics + history ----

export type BannerSlotMetrics = {
  id: string;
  domain: string;
  is_paid: boolean;
  source: string;
  starts_at: string;
  ends_at: string;
  impressions: number;
  clicks: number;
  seconds_shown: number;
  last_shown_at: string | null;
  /** Domain accent color (matches the slot's banner color). */
  brand_color: string | null;
  /** Click-through rate 0..1 */
  ctr: number;
  /** Total scheduled window (seconds). */
  window_seconds: number;
  /** Impressions-per-hour, averaged over elapsed window. */
  impressions_per_hour: number;
};

export type BannerSlotHistoryRow = {
  id: string;
  slot_id: string | null;
  domain: string;
  label_price: number | null;
  currency: string | null;
  label_kind: string | null;
  is_paid: boolean;
  source: string;
  starts_at: string;
  ends_at: string;
  impressions: number;
  clicks: number;
  seconds_shown: number;
  ctr: number;
  archived_at: string;
  logo_url: string | null;
  brand_color: string | null;
  account_name: string | null;
  account_number: string | null;
};

/** Public: banner increments its own impression/click counters. */
export const trackBannerSlotMetric = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        slotId: z.string().uuid(),
        kind: z.enum(["impression", "click", "tick"]),
        seconds: z.number().int().min(0).max(3600).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const sb = publicClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (sb as any).rpc("bump_banner_slot_metric", {
      p_slot_id: data.slotId,
      p_kind: data.kind,
      p_seconds: data.seconds ?? 0,
    });
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const };
  });

/** Admin: live slots with computed rate metrics. */
export const adminListBannerSlotMetrics = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<BannerSlotMetrics[]> => {
    const { data, error } = await context.supabase
      .from("homepage_banner_slots")
      .select(
        "id, domain, is_paid, source, starts_at, ends_at, impressions, clicks, seconds_shown, last_shown_at, brand_color",
      )
      .order("is_paid", { ascending: false })
      .order("ends_at", { ascending: true });
    if (error) throw error;
    const now = Date.now();
    return (data ?? []).map((r) => {
      const impressions = Number(r.impressions ?? 0);
      const clicks = Number(r.clicks ?? 0);
      const startMs = new Date(r.starts_at as string).getTime();
      const endMs = new Date(r.ends_at as string).getTime();
      const windowSec = Math.max(0, Math.round((endMs - startMs) / 1000));
      const elapsedSec = Math.max(1, Math.round((Math.min(now, endMs) - startMs) / 1000));
      return {
        id: r.id as string,
        domain: r.domain as string,
        is_paid: Boolean(r.is_paid),
        source: r.source as string,
        starts_at: r.starts_at as string,
        ends_at: r.ends_at as string,
        impressions,
        clicks,
        seconds_shown: Number(r.seconds_shown ?? 0),
        last_shown_at: (r.last_shown_at as string | null) ?? null,
        brand_color: (r.brand_color as string | null) ?? null,
        ctr: impressions > 0 ? clicks / impressions : 0,
        window_seconds: windowSec,
        impressions_per_hour: (impressions / elapsedSec) * 3600,
      };
    });
  });

/** Admin: archived (ended) slots for history charts. */
export const adminListBannerSlotHistory = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(365).default(90),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<BannerSlotHistoryRow[]> => {
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
    const { data: rows, error } = await context.supabase
      .from("homepage_banner_slots_history")
      .select("*")
      .gte("archived_at", since)
      .order("archived_at", { ascending: false })
      .limit(data.limit);
    if (error) throw error;
    return (rows ?? []) as unknown as BannerSlotHistoryRow[];
  });

/** Admin: run archive job on demand. */
export const adminArchiveExpiredBannerSlots = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (context.supabase as any).rpc(
      "archive_expired_banner_slots",
    );
    if (error) throw error;
    return { archived: Number(data ?? 0) };
  });

// ---- Drops takeover -----------------------------------------------------
//
// One-click "replace all banner slots with the top available drops" toggle.
// When activated, the current slot rows (including adverts, paid slots, etc.)
// are snapshotted to `platform_settings` and the slots table is replaced with
// fresh drop-sourced rows. When deactivated, the snapshot is restored and the
// drop rows are removed, leaving the original slots (with their original IDs)
// in place so audit/analytics references remain valid.

const TAKEOVER_SNAPSHOT_KEY = "banner_drops_takeover_snapshot";
const TAKEOVER_ACTIVE_KEY = "banner_drops_takeover_active";

export type DropsTakeoverState = {
  active: boolean;
  snapshot_at: string | null;
  snapshot_count: number;
  drop_slot_count: number;
  undo_until: string | null;
  undo_window_ms: number;
};

export const adminGetDropsTakeoverState = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<DropsTakeoverState> => {
    const { TAKEOVER_UNDO_KEY, TAKEOVER_UNDO_WINDOW_MS } = await import(
      "./homepage-banner-takeover.server"
    );
    const [{ data: rows }, { count }] = await Promise.all([
      context.supabase
        .from("platform_settings")
        .select("key, value")
        .in("key", [TAKEOVER_ACTIVE_KEY, TAKEOVER_SNAPSHOT_KEY, TAKEOVER_UNDO_KEY]),
      context.supabase
        .from("homepage_banner_slots")
        .select("id", { count: "exact", head: true })
        .eq("source", "drop"),
    ]);
    const map = new Map((rows ?? []).map((r) => [r.key, r.value as unknown]));
    const snap = map.get(TAKEOVER_SNAPSHOT_KEY) as
      | { snapshot_at?: string; slots?: unknown[] }
      | null
      | undefined;
    const undoRaw = map.get(TAKEOVER_UNDO_KEY);
    const undoUntil = typeof undoRaw === "string" ? undoRaw : null;
    return {
      active: map.get(TAKEOVER_ACTIVE_KEY) === true,
      snapshot_at: snap?.snapshot_at ?? null,
      snapshot_count: Array.isArray(snap?.slots) ? snap!.slots!.length : 0,
      drop_slot_count: count ?? 0,
      undo_until: undoUntil,
      undo_window_ms: TAKEOVER_UNDO_WINDOW_MS,
    };
  });

export const adminActivateDropsTakeover = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(24).default(12),
        duration_days: z.number().int().min(1).max(30).default(7),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { runTakeoverActivate } = await import("./homepage-banner-takeover.server");
    return runTakeoverActivate(context.supabase, {
      limit: data.limit,
      duration_days: data.duration_days,
      actor_id: context.userId,
      source: "manual",
    });
  });


export const adminDeactivateDropsTakeover = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const { runTakeoverDeactivate } = await import("./homepage-banner-takeover.server");
    return runTakeoverDeactivate(context.supabase, {
      actor_id: context.userId,
      source: "manual",
    });
  });

export const adminUndoDropsTakeover = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    const { TAKEOVER_UNDO_KEY, runTakeoverDeactivate } = await import(
      "./homepage-banner-takeover.server"
    );
    const { data: row } = await context.supabase
      .from("platform_settings")
      .select("value")
      .eq("key", TAKEOVER_UNDO_KEY)
      .maybeSingle();
    const undoUntilRaw = row?.value as unknown;
    const undoUntil = typeof undoUntilRaw === "string" ? undoUntilRaw : null;
    if (!undoUntil) {
      throw new Error("Undo window has expired — use Deactivate to restore.");
    }
    if (new Date(undoUntil).getTime() <= Date.now()) {
      throw new Error("Undo window has expired — use Deactivate to restore.");
    }
    return runTakeoverDeactivate(context.supabase, {
      actor_id: context.userId,
      source: "undo",
    });
  });

// ---- Scheduler ---------------------------------------------------------
export type DropsTakeoverSchedule = {
  enabled: boolean;
  activate_cron: string;
  deactivate_cron: string | null;
  limit: number;
  duration_days: number;
  activate_active?: boolean | null;
  deactivate_active?: boolean | null;
};

export const adminGetDropsTakeoverSchedule = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<DropsTakeoverSchedule> => {
    const { data, error } = await context.supabase.rpc("admin_get_takeover_schedule");
    if (error) throw error;
    const raw = (data ?? {}) as {
      config?: {
        enabled?: boolean;
        activate_cron?: string;
        deactivate_cron?: string | null;
        limit?: number;
        duration_days?: number;
      };
      activate?: { schedule?: string; active?: boolean } | null;
      deactivate?: { schedule?: string; active?: boolean } | null;
    };
    const cfg = raw.config ?? {};
    return {
      enabled: Boolean(cfg.enabled ?? false),
      activate_cron: cfg.activate_cron ?? "0 9 * * *",
      deactivate_cron: cfg.deactivate_cron ?? null,
      limit: Number(cfg.limit ?? 12),
      duration_days: Number(cfg.duration_days ?? 7),
      activate_active: raw.activate?.active ?? null,
      deactivate_active: raw.deactivate?.active ?? null,
    };
  });

export const adminSetDropsTakeoverSchedule = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        activate_cron: z.string().min(3).max(120),
        deactivate_cron: z.string().max(120).nullable().optional(),
        limit: z.number().int().min(1).max(24).default(12),
        duration_days: z.number().int().min(1).max(30).default(7),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) throw new Error("CRON_SECRET not configured");
    const base =
      process.env.PUBLIC_APP_URL ??
      "https://project--48b16d74-b6e0-4c6c-9f26-1c6d86cd1306.lovable.app";
    const url = `${base.replace(/\/$/, "")}/api/public/hooks/drops-takeover`;

    const { error } = await context.supabase.rpc("admin_set_takeover_schedule", {
      p_enabled: data.enabled,
      p_activate_cron: data.activate_cron,
      p_deactivate_cron: data.deactivate_cron ?? "",
      p_limit: data.limit,
      p_duration_days: data.duration_days,
      p_url: url,
      p_secret: secret,
    });
    if (error) throw error;

    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "admin",
        action: "banner.drops_takeover.schedule_update",
        actor_id: context.userId,
        target_type: "platform_settings",
        details: { ...data, url },
      });
    } catch {}

    return { ok: true };
  });


// ---- Change log --------------------------------------------------------
type JsonValue =
  | string | number | boolean | null
  | JsonValue[]
  | { [k: string]: JsonValue };

export type DropsTakeoverLogEntry = {
  id: string;
  created_at: string;
  action: "activate" | "deactivate";
  actor_id: string | null;
  actor_email: string | null;
  details: JsonValue;
};

export const adminListDropsTakeoverLog = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(100).default(25) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<DropsTakeoverLogEntry[]> => {
    const { data: rows, error } = await context.supabase
      .from("audit_logs")
      .select("id, created_at, action, actor_id, actor_email, details")
      .in("action", [
        "banner.drops_takeover.activate",
        "banner.drops_takeover.deactivate",
      ])
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw error;
    return (rows ?? []).map((r) => ({
      id: r.id as string,
      created_at: r.created_at as string,
      action: (r.action as string).endsWith("activate") &&
        !(r.action as string).endsWith("deactivate")
        ? "activate"
        : "deactivate",
      actor_id: (r.actor_id as string | null) ?? null,
      actor_email: (r.actor_email as string | null) ?? null,
      details: (r.details as JsonValue) ?? {},
    }));
  });

export type DropsTakeoverPreview = {
  current: Array<{
    id: string;
    domain: string | null;
    label_kind: string | null;
    is_paid: boolean | null;
    source: string | null;
    brand_color: string | null;
    ends_at: string | null;
    sort_order: number | null;
  }>;
  incoming: Array<{
    domain: string;
    score: number | null;
    registrar: string | null;
    is_premium: boolean | null;
    premium_price_usd: number | null;
  }>;
  duration_days: number;
  ends_at: string;
};

export const adminPreviewDropsTakeover = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(24).default(12),
        duration_days: z.number().int().min(1).max(30).default(7),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<DropsTakeoverPreview> => {
    const [{ data: current, error: curErr }, { data: drops, error: dropsErr }] =
      await Promise.all([
        context.supabase
          .from("homepage_banner_slots")
          .select("id, domain, label_kind, is_paid, source, brand_color, ends_at, sort_order")
          .order("sort_order", { ascending: true }),
        context.supabase
          .from("dropped_domains")
          .select("domain, score, registrar, is_premium, premium_price_usd")
          .eq("status", "approved")
          .eq("is_available", true)
          .order("score", { ascending: false })
          .order("seen_at", { ascending: false })
          .limit(data.limit),
      ]);
    if (curErr) throw curErr;
    if (dropsErr) throw dropsErr;
    const endsAt = new Date(Date.now() + data.duration_days * 86400_000).toISOString();
    return {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      current: (current ?? []) as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      incoming: (drops ?? []) as any,
      duration_days: data.duration_days,
      ends_at: endsAt,
    };
  });

// ---- Quick add top drops -----------------------------------------------
//
// Non-destructive counterpart to the full takeover: fetch a shortlist of
// top approved+available drops so the admin can hand-pick a few and append
// them as new banner slots (without wiping existing ones).

export type QuickDropCandidate = {
  domain: string;
  score: number | null;
  registrar: string | null;
  is_premium: boolean | null;
  premium_price_usd: number | null;
  already_on_banner: boolean;
};

export const adminListTopDropsForBanner = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(50).default(20) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<QuickDropCandidate[]> => {
    const [{ data: drops, error: dropsErr }, { data: existing, error: exErr }] =
      await Promise.all([
        context.supabase
          .from("dropped_domains")
          .select("domain, score, registrar, is_premium, premium_price_usd")
          .eq("status", "approved")
          .eq("is_available", true)
          .order("score", { ascending: false })
          .order("seen_at", { ascending: false })
          .limit(data.limit),
        context.supabase.from("homepage_banner_slots").select("domain"),
      ]);
    if (dropsErr) throw dropsErr;
    if (exErr) throw exErr;
    const onBanner = new Set(
      (existing ?? []).map((r) => String((r as { domain: string }).domain).toLowerCase()),
    );
    return (drops ?? []).map((d) => ({
      domain: d.domain as string,
      score: (d.score as number | null) ?? null,
      registrar: (d.registrar as string | null) ?? null,
      is_premium: (d.is_premium as boolean | null) ?? null,
      premium_price_usd: (d.premium_price_usd as number | null) ?? null,
      already_on_banner: onBanner.has(String(d.domain).toLowerCase()),
    }));
  });

export const adminAppendTopDropsToBanner = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({
        domains: z.array(z.string().min(1).max(253)).min(1).max(24),
        duration_days: z.number().int().min(1).max(30).default(7),
        glow: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const uniq = Array.from(new Set(data.domains.map((s) => s.toLowerCase())));

    const [{ data: drops, error: dropsErr }, { data: existing, error: exErr }, dropsMod] =
      await Promise.all([
        context.supabase
          .from("dropped_domains")
          .select("domain, registrar, affiliate_override_url, is_premium, premium_price_usd")
          .in("domain", uniq),
        context.supabase.from("homepage_banner_slots").select("domain, sort_order"),
        import("./dropped-domains.functions"),
      ]);
    if (dropsErr) throw dropsErr;
    if (exErr) throw exErr;
    const { readAffiliates, buildRegisterUrl } = dropsMod;
    const { readDefaultRegistrar } = await import("./dropped-domains.server");
    const [affiliates, defaultRegistrar] = await Promise.all([
      readAffiliates(),
      readDefaultRegistrar(),
    ]);

    const alreadyOnBanner = new Set(
      (existing ?? []).map((r) => String((r as { domain: string }).domain).toLowerCase()),
    );
    const maxSort = (existing ?? []).reduce(
      (m, r) => Math.max(m, Number((r as { sort_order: number }).sort_order ?? 0)),
      0,
    );

    const now = new Date();
    const endsAt = new Date(now.getTime() + data.duration_days * 86400_000);
    let nextSort = maxSort + 1;
    let skipped_duplicate = 0;
    let skipped_not_found = 0;
    const rows: Array<Record<string, unknown>> = [];

    for (const d of uniq) {
      if (alreadyOnBanner.has(d)) {
        skipped_duplicate++;
        continue;
      }
      const drop = (drops ?? []).find(
        (r) => String((r as { domain: string }).domain).toLowerCase() === d,
      ) as
        | {
            domain: string;
            registrar: string | null;
            affiliate_override_url: string | null;
            is_premium: boolean | null;
            premium_price_usd: number | null;
          }
        | undefined;
      if (!drop) {
        skipped_not_found++;
        continue;
      }
      const registrar = (drop.registrar ?? defaultRegistrar) as Parameters<
        typeof buildRegisterUrl
      >[1];
      const cta =
        drop.affiliate_override_url || buildRegisterUrl(drop.domain, registrar, affiliates);
      rows.push({
        domain: drop.domain,
        label_price:
          drop.is_premium && drop.premium_price_usd ? Number(drop.premium_price_usd) : null,
        currency: "USD",
        label_kind: "drop",
        cta_url: cta,
        starts_at: now.toISOString(),
        ends_at: endsAt.toISOString(),
        is_paid: false,
        glow: data.glow,
        sort_order: nextSort++,
        source: "drop",
        color_source: "auto",
        duration_days: data.duration_days,
        status: "active",
        created_by: context.userId,
      });
    }

    if (rows.length > 0) {
      const { error: insErr } = await context.supabase
        .from("homepage_banner_slots")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .insert(rows as any);
      if (insErr) throw insErr;
    }

    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "admin",
        action: "banner.quick_add_top_drops",
        actor_id: context.userId,
        target_type: "homepage_banner_slots",
        details: {
          inserted: rows.length,
          skipped_duplicate,
          skipped_not_found,
          duration_days: data.duration_days,
          domains: rows.map((r) => r.domain as string),
        },
      });
    } catch {}

    return {
      inserted: rows.length,
      skipped_duplicate,
      skipped_not_found,
      ends_at: endsAt.toISOString(),
    };
  });



