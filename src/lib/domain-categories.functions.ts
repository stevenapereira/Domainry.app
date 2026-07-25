// Server functions for viewing and editing the keyword→category mappings
// (icon, hue, saturation, font, keywords) that power the drops grid's
// per-domain identity. Public list is available to anonymous visitors so
// the same defs render during SSR; all writes require an admin.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import {
  DEFAULT_CATEGORY_DEFS,
  ICON_LIBRARY,
  FONT_LIBRARY,
  type CategoryDef,
} from "@/lib/domain-category";

const DefSchema = z.object({
  key: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/i, "letters, numbers, - or _ only"),
  label: z.string().min(1).max(80),
  icon_key: z.string().min(1).max(64),
  hue: z.number().int().min(0).max(360),
  saturation: z.number().int().min(0).max(100),
  font_key: z.string().min(1).max(64),
  keywords: z.array(z.string().min(1).max(48)).max(200),
  sort_order: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
});

function validateRefs(def: z.infer<typeof DefSchema>) {
  if (!ICON_LIBRARY[def.icon_key]) throw new Error(`Unknown icon: ${def.icon_key}`);
  if (!FONT_LIBRARY[def.font_key]) throw new Error(`Unknown font: ${def.font_key}`);
}

// Public: return all enabled defs (admin editor also uses this via listAll).
export const listCategoryDefs = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await supabase
    .from("domain_category_defs")
    .select("key,label,icon_key,hue,saturation,font_key,keywords,sort_order,enabled")
    .eq("enabled", true)
    .order("sort_order", { ascending: true });
  if (error) return { categories: [] as CategoryDef[] };
  return { categories: (data ?? []) as CategoryDef[] };
});

async function assertAdmin(supabase: any, userId: string) {
  const { data } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (!data) throw new Error("Forbidden");
}

// Admin: list all defs including disabled.
export const listAllCategoryDefs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("domain_category_defs")
      .select("key,label,icon_key,hue,saturation,font_key,keywords,sort_order,enabled")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return { categories: (data ?? []) as CategoryDef[] };
  });

// Admin: upsert one definition. Keywords are lower-cased + de-duped.
export const upsertCategoryDef = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: unknown) => DefSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    validateRefs(data);
    const { writeAudit } = await import("@/lib/audit.server");
    const kws = Array.from(new Set(data.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean)));
    const key = data.key.toLowerCase();
    const { data: prev } = await context.supabase
      .from("domain_category_defs")
      .select("key,label,icon_key,hue,saturation,font_key,keywords,sort_order,enabled")
      .eq("key", key)
      .maybeSingle();
    const row = {
      key,
      label: data.label,
      icon_key: data.icon_key,
      hue: data.hue,
      saturation: data.saturation,
      font_key: data.font_key,
      keywords: kws,
      sort_order: data.sort_order ?? 100,
      enabled: data.enabled ?? true,
    };
    const { error } = await context.supabase
      .from("domain_category_defs")
      .upsert(row, { onConflict: "key" });
    if (error) throw error;
    await writeAudit({
      category: "content",
      action: "category_def.upsert",
      actor_id: context.userId,
      target_type: "category_def",
      target_id: key,
      details: { before: prev ?? null, after: row },
    });
    return { ok: true };
  });

export const deleteCategoryDef = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input: unknown) => z.object({ key: z.string().min(1) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { writeAudit } = await import("@/lib/audit.server");
    const { data: prev } = await context.supabase
      .from("domain_category_defs")
      .select("key,label,icon_key,hue,saturation,font_key,keywords,sort_order,enabled")
      .eq("key", data.key)
      .maybeSingle();
    const { error } = await context.supabase
      .from("domain_category_defs")
      .delete()
      .eq("key", data.key);
    if (error) throw error;
    await writeAudit({
      category: "content",
      action: "category_def.delete",
      actor_id: context.userId,
      target_type: "category_def",
      target_id: data.key,
      details: { before: prev ?? null },
    });
    return { ok: true };
  });

// Admin: replace the whole set with the built-in defaults. Deletes rows
// whose keys aren't in the seed, and upserts every default.
export const resetCategoryDefsToDefaults = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { writeAudit } = await import("@/lib/audit.server");
    const { data: prevAll } = await context.supabase
      .from("domain_category_defs")
      .select("key,label,icon_key,hue,saturation,font_key,keywords,sort_order,enabled");
    const rows = DEFAULT_CATEGORY_DEFS.map((d) => ({
      key: d.key,
      label: d.label,
      icon_key: d.icon_key,
      hue: d.hue,
      saturation: d.saturation,
      font_key: d.font_key,
      keywords: d.keywords,
      sort_order: d.sort_order ?? 100,
      enabled: d.enabled ?? true,
    }));
    const { error: upErr } = await context.supabase
      .from("domain_category_defs")
      .upsert(rows, { onConflict: "key" });
    if (upErr) throw upErr;
    await writeAudit({
      category: "content",
      action: "category_def.reset",
      actor_id: context.userId,
      target_type: "category_def",
      details: { before: prevAll ?? [], count: rows.length },
    });
    return { ok: true, count: rows.length };
  });


// Public helper for editor + drops route to know what's available.
export const listCategoryLibraries = createServerFn({ method: "GET" }).handler(async () => {
  return {
    icons: Object.keys(ICON_LIBRARY).sort(),
    fonts: Object.entries(FONT_LIBRARY).map(([key, v]) => ({ key, label: v.label, className: v.className })),
    defaultsCount: DEFAULT_CATEGORY_DEFS.length,
  };
});
