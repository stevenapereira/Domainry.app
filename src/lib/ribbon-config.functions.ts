import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/require-admin";

export type RibbonConfig = {
  offset_x_px: number;
  padding_x_rem: number;
  padding_y_rem: number;
  font_size_px: number;
  tracking_em: number;
  radius_rem: number;
  opacity: number;
  gap_rem: number;
  premium_bg: string;
  premium_fg: string;
  premium_border: string;
  featured_bg: string;
  featured_fg: string;
  featured_border: string;
};

export const RIBBON_DEFAULTS: RibbonConfig = {
  offset_x_px: 99,
  padding_x_rem: 0.75,
  padding_y_rem: 0.125,
  font_size_px: 9,
  tracking_em: 0.18,
  radius_rem: 0.375,
  opacity: 1,
  gap_rem: 0.25,
  premium_bg: "#f59e0b",
  premium_fg: "#000000",
  premium_border: "rgba(245, 158, 11, 0.7)",
  featured_bg: "#c9a86a",
  featured_fg: "#1a120a",
  featured_border: "rgba(201, 168, 106, 0.7)",
};

const KEY = "ribbon_config";

export const getRibbonConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<RibbonConfig> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin
        .from("platform_settings")
        .select("value")
        .eq("key", KEY)
        .maybeSingle();
      const raw = (data?.value ?? {}) as Partial<RibbonConfig>;
      return { ...RIBBON_DEFAULTS, ...raw };
    } catch {
      return RIBBON_DEFAULTS;
    }
  },
);

const inputSchema = z.object({
  offset_x_px: z.number().min(-500).max(500),
  padding_x_rem: z.number().min(0).max(3),
  padding_y_rem: z.number().min(0).max(2),
  font_size_px: z.number().min(6).max(24),
  tracking_em: z.number().min(0).max(1),
  radius_rem: z.number().min(0).max(2),
  opacity: z.number().min(0).max(1),
  gap_rem: z.number().min(0).max(2),
  premium_bg: z.string().min(1).max(64),
  premium_fg: z.string().min(1).max(64),
  premium_border: z.string().min(1).max(64),
  featured_bg: z.string().min(1).max(64),
  featured_fg: z.string().min(1).max(64),
  featured_border: z.string().min(1).max(64),
});

export const updateRibbonConfig = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => inputSchema.parse(d))
  .handler(async ({ data, context }): Promise<RibbonConfig> => {
    const { error } = await context.supabase
      .from("platform_settings")
      .upsert(
        {
          key: KEY,
          value: data,
          updated_by: context.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    if (error) throw error;
    try {
      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "security",
        action: "ribbon_config.update",
        actor_id: context.userId,
        target_type: "platform_settings",
        details: data,
      });
    } catch {}
    return data;
  });
