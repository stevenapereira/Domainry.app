import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";


export type PlatformSettings = {
  platform_fee_rate: number;
  grace_days: number;
  humbleworth_max_attempts: number;
  humbleworth_backoff_base_ms: number;
  humbleworth_backoff_max_ms: number;
  humbleworth_cooldown_min_ms: number;
  humbleworth_cooldown_max_ms: number;
  rdap_stale_minutes: number;
  rdap_registered_at_ttl_hours: number;
  rdap_failure_cooldown_minutes: number;
};

const DEFAULTS: PlatformSettings = {
  platform_fee_rate: 0.1,
  grace_days: 7,
  humbleworth_max_attempts: 6,
  humbleworth_backoff_base_ms: 500,
  humbleworth_backoff_max_ms: 4000,
  humbleworth_cooldown_min_ms: 60_000,
  humbleworth_cooldown_max_ms: 15 * 60_000,
  rdap_stale_minutes: 20,
  rdap_registered_at_ttl_hours: 720,
  rdap_failure_cooldown_minutes: 10,
};

export const getPlatformSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PlatformSettings> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const { data, error } = await context.supabase
      .from("platform_settings")
      .select("key, value");
    if (error) throw error;

    const map = new Map((data ?? []).map((r) => [r.key, r.value]));
    const num = (k: keyof PlatformSettings) => Number(map.get(k) ?? DEFAULTS[k]);
    return {
      platform_fee_rate: num("platform_fee_rate"),
      grace_days: num("grace_days"),
      humbleworth_max_attempts: num("humbleworth_max_attempts"),
      humbleworth_backoff_base_ms: num("humbleworth_backoff_base_ms"),
      humbleworth_backoff_max_ms: num("humbleworth_backoff_max_ms"),
      humbleworth_cooldown_min_ms: num("humbleworth_cooldown_min_ms"),
      humbleworth_cooldown_max_ms: num("humbleworth_cooldown_max_ms"),
      rdap_stale_minutes: num("rdap_stale_minutes"),
      rdap_registered_at_ttl_hours: num("rdap_registered_at_ttl_hours"),
      rdap_failure_cooldown_minutes: num("rdap_failure_cooldown_minutes"),
    };
  });

const updateInput = z
  .object({
    platform_fee_rate: z.number().min(0).max(0.5),
    grace_days: z.number().int().min(0).max(90),
    humbleworth_max_attempts: z.number().int().min(1).max(30),
    humbleworth_backoff_base_ms: z.number().int().min(50).max(60_000),
    humbleworth_backoff_max_ms: z.number().int().min(100).max(120_000),
    humbleworth_cooldown_min_ms: z.number().int().min(1_000).max(60 * 60_000),
    humbleworth_cooldown_max_ms: z.number().int().min(1_000).max(24 * 60 * 60_000),
    rdap_stale_minutes: z.number().int().min(0).max(60 * 24 * 30), // up to 30 days
    rdap_registered_at_ttl_hours: z.number().int().min(0).max(24 * 365 * 5), // up to 5 years
    rdap_failure_cooldown_minutes: z.number().int().min(0).max(60 * 24), // up to 24 hours
  })
  .refine((v) => v.humbleworth_backoff_max_ms >= v.humbleworth_backoff_base_ms, {
    message: "backoff max must be ≥ base",
    path: ["humbleworth_backoff_max_ms"],
  })
  .refine((v) => v.humbleworth_cooldown_max_ms >= v.humbleworth_cooldown_min_ms, {
    message: "cooldown max must be ≥ min",
    path: ["humbleworth_cooldown_max_ms"],
  });

export const updatePlatformSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => updateInput.parse(d))
  .handler(async ({ data, context }): Promise<PlatformSettings> => {


    const nowIso = new Date().toISOString();
    const rows = (Object.keys(data) as (keyof typeof data)[]).map((key) => ({
      key,
      value: data[key],
      updated_by: context.userId,
      updated_at: nowIso,
    }));
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(rows, { onConflict: "key" });
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "security",
      action: "platform_settings.update",
      actor_id: context.userId,
      target_type: "platform_settings",
      details: data,
    });
    // Bust the in-memory tuning cache so new values take effect immediately.
    try {
      const mod = await import("@/lib/dropped-domains.functions");
      mod.invalidateHumbleworthTuningCache();
    } catch {}
    return data;
  });
