import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { requireAdmin } from "@/lib/require-admin";

export type SeoOverride = {
  id: string;
  scope: "route" | "listing";
  key: string;
  title: string | null;
  description: string | null;
  og_title: string | null;
  og_description: string | null;
  og_image: string | null;
  canonical_url: string | null;
  keywords: string | null;
  h1: string | null;
  intro_md: string | null;
  faq_json: Array<{ q: string; a: string }> | null;
  noindex: boolean;
  updated_at: string;
};

function publicClient() {
  const url = process.env.SUPABASE_URL!;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
          h.delete("Authorization");
        }
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

const scopeKey = z.object({
  scope: z.enum(["route", "listing"]),
  key: z.string().min(1).max(500),
});

export const getSeoOverride = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => scopeKey.parse(d))
  .handler(async ({ data }): Promise<SeoOverride | null> => {
    const supabase = publicClient();
    const { data: row } = await supabase
      .from("seo_overrides")
      .select("*")
      .eq("scope", data.scope)
      .eq("key", data.key)
      .maybeSingle();
    return (row ?? null) as SeoOverride | null;
  });

export const listSeoOverrides = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) =>
    z
      .object({ scope: z.enum(["route", "listing"]).optional(), q: z.string().optional() })
      .optional()
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<SeoOverride[]> => {
    let query = context.supabase.from("seo_overrides").select("*").order("scope").order("key");
    if (data?.scope) query = query.eq("scope", data.scope);
    if (data?.q) query = query.ilike("key", `%${data.q}%`);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return (rows ?? []) as SeoOverride[];
  });

const upsertSchema = scopeKey.extend({
  title: z.string().max(200).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  og_title: z.string().max(200).nullable().optional(),
  og_description: z.string().max(500).nullable().optional(),
  og_image: z.string().max(1000).nullable().optional(),
  canonical_url: z.string().max(1000).nullable().optional(),
  keywords: z.string().max(500).nullable().optional(),
  h1: z.string().max(200).nullable().optional(),
  intro_md: z.string().max(4000).nullable().optional(),
  faq_json: z
    .array(z.object({ q: z.string(), a: z.string() }))
    .nullable()
    .optional(),
  noindex: z.boolean().optional(),
});

export const upsertSeoOverride = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => upsertSchema.parse(d))
  .handler(async ({ data, context }) => {
    const payload = { ...data, updated_by: context.userId } as unknown as Record<string, unknown>;
    const { error } = await context.supabase
      .from("seo_overrides")
      .upsert(payload as never, { onConflict: "scope,key" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteSeoOverride = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => scopeKey.parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("seo_overrides")
      .delete()
      .eq("scope", data.scope)
      .eq("key", data.key);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
