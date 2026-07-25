import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";
import { defaultFlagEnabled } from "@/lib/visibility-defaults";

export type FeatureFlag = {
  key: string;
  enabled: boolean;
  label: string;
  description: string | null;
  updated_at?: string;
};

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

/** Public read: everyone can see which features are on/off. */
export const getFeatureFlags = createServerFn({ method: "GET" }).handler(
  async (): Promise<Record<string, boolean>> => {
    // Seed with code-level defaults for this environment so callers get the
    // intended state even when no admin row exists yet.
    const { getAllDefaults } = await import("@/lib/visibility-defaults");
    const out: Record<string, boolean> = { ...getAllDefaults().flags };
    try {
      const sb = publicClient();
      const { data, error } = await sb.from("feature_flags").select("key, enabled");
      if (error || !data) return out;
      for (const row of data) out[row.key] = row.enabled;
      return out;
    } catch {
      return out;
    }
  },
);

/** Server-side guard used by mutation server functions. */
export async function assertFeatureEnabled(key: string) {
  const sb = publicClient();
  const { data } = await sb.from("feature_flags").select("enabled").eq("key", key).maybeSingle();
  // Row present → its value wins. Row missing → fall back to the code-level
  // default for the current environment.
  const enabled = data ? data.enabled : defaultFlagEnabled(key);
  if (enabled === false) {
    throw new Error(`This feature is temporarily disabled by an administrator.`);
  }
}

export const adminListFeatureFlags = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<FeatureFlag[]> => {
    const { data, error } = await context.supabase
      .from("feature_flags")
      .select("*")
      .order("key");
    if (error) throw error;
    return (data ?? []) as FeatureFlag[];
  });

export const adminSetFeatureFlag = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z.object({ key: z.string().min(1).max(64), enabled: z.boolean() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("feature_flags")
      .update({
        enabled: data.enabled,
        updated_at: new Date().toISOString(),
        updated_by: context.userId,
      })
      .eq("key", data.key);
    if (error) throw error;
    return { ok: true };
  });

/** Bulk switch: turn every feature flag on or off in a single call. */
export const adminSetAllFeatureFlags = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error, count } = await context.supabase
      .from("feature_flags")
      .update(
        {
          enabled: data.enabled,
          updated_at: new Date().toISOString(),
          updated_by: context.userId,
        },
        { count: "exact" },
      )
      .not("key", "is", null);
    if (error) throw error;
    return { ok: true, updated: count ?? 0 };
  });

