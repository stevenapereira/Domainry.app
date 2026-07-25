import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

export type MembershipTier = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  price_cents: number;
  closing_fee_bps: number;
  can_sell: boolean;
  can_rent: boolean;
  can_auction: boolean;
  show_in_browse: boolean;
  show_on_home: boolean;
  max_active_listings: number | null;
  perk_priority_support: boolean;
  perk_editorial_curation: boolean;
  perk_verified_badge: boolean;
  feature_bullets: string[];
  most_popular: boolean;
  sort_order: number;
  published: boolean;
};

export type PromotionAddon = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_cents: number;
  duration_days: number;
  active: boolean;
  sort_order: number;
};

function mapTier(r: Record<string, unknown>): MembershipTier {
  const bullets = r.feature_bullets;
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    tagline: (r.tagline as string | null) ?? null,
    price_cents: Number(r.price_cents ?? 0),
    closing_fee_bps: Number(r.closing_fee_bps ?? 0),
    can_sell: !!r.can_sell,
    can_rent: !!r.can_rent,
    can_auction: !!r.can_auction,
    show_in_browse: !!r.show_in_browse,
    show_on_home: !!r.show_on_home,
    max_active_listings: (r.max_active_listings as number | null) ?? null,
    perk_priority_support: !!r.perk_priority_support,
    perk_editorial_curation: !!r.perk_editorial_curation,
    perk_verified_badge: !!r.perk_verified_badge,
    feature_bullets: Array.isArray(bullets) ? (bullets as string[]) : [],
    most_popular: !!r.most_popular,
    sort_order: Number(r.sort_order ?? 100),
    published: !!r.published,
  };
}

function mapAddon(r: Record<string, unknown>): PromotionAddon {
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    price_cents: Number(r.price_cents ?? 0),
    duration_days: Number(r.duration_days ?? 7),
    active: !!r.active,
    sort_order: Number(r.sort_order ?? 100),
  };
}

// Drop metadata from admin schema to keep types serializable.

export const listPublishedTiers = createServerFn({ method: "GET" }).handler(
  async (): Promise<MembershipTier[]> => {
    const supabase = publicClient();
    const { data, error } = await supabase
      .from("membership_tiers")
      .select("*")
      .eq("published", true)
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((r) => mapTier(r as Record<string, unknown>));
  },
);

export const listActiveAddons = createServerFn({ method: "GET" }).handler(
  async (): Promise<PromotionAddon[]> => {
    const supabase = publicClient();
    const { data, error } = await supabase
      .from("promotion_addons")
      .select("*")
      .eq("active", true)
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((r) => mapAddon(r as Record<string, unknown>));
  },
);

// ---------- Admin ----------

export const adminListTiers = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<MembershipTier[]> => {
    const { data, error } = await context.supabase
      .from("membership_tiers")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((r) => mapTier(r as Record<string, unknown>));
  });

export const adminListAddons = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async ({ context }): Promise<PromotionAddon[]> => {
    const { data, error } = await context.supabase
      .from("promotion_addons")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((r) => mapAddon(r as Record<string, unknown>));
  });

const tierUpsert = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/, "lowercase, digits, _ or -"),
  name: z.string().min(1).max(120),
  tagline: z.string().max(240).nullable().optional(),
  price_cents: z.number().int().min(0).max(1_000_000),
  closing_fee_bps: z.number().int().min(0).max(5000),
  can_sell: z.boolean(),
  can_rent: z.boolean(),
  can_auction: z.boolean(),
  show_in_browse: z.boolean(),
  show_on_home: z.boolean(),
  max_active_listings: z.number().int().min(0).max(100_000).nullable().optional(),
  perk_priority_support: z.boolean(),
  perk_editorial_curation: z.boolean(),
  perk_verified_badge: z.boolean(),
  feature_bullets: z.array(z.string().max(240)).max(20),
  most_popular: z.boolean(),
  sort_order: z.number().int().min(0).max(100_000),
  published: z.boolean(),
});

export const adminUpsertTier = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => tierUpsert.parse(d))
  .handler(async ({ data, context }): Promise<MembershipTier> => {
    const row = { ...data, updated_at: new Date().toISOString() };
    const { data: out, error } = await context.supabase
      .from("membership_tiers")
      .upsert(row, { onConflict: data.id ? "id" : "slug" })
      .select()
      .single();
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "membership_tier.upsert",
      actor_id: context.userId,
      target_type: "membership_tier",
      target_id: out.id,
      details: { slug: data.slug },
    });
    return mapTier(out as Record<string, unknown>);
  });

export const adminDeleteTier = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("membership_tiers").delete().eq("id", data.id);
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "membership_tier.delete",
      actor_id: context.userId,
      target_type: "membership_tier",
      target_id: data.id,
    });
    return { ok: true };
  });

const addonUpsert = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().min(1).max(80).regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(160),
  description: z.string().max(600).nullable().optional(),
  price_cents: z.number().int().min(0).max(1_000_000),
  duration_days: z.number().int().min(1).max(3650),
  active: z.boolean(),
  sort_order: z.number().int().min(0).max(100_000),
});

export const adminUpsertAddon = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => addonUpsert.parse(d))
  .handler(async ({ data, context }): Promise<PromotionAddon> => {
    const row = { ...data, updated_at: new Date().toISOString() };
    const { data: out, error } = await context.supabase
      .from("promotion_addons")
      .upsert(row, { onConflict: data.id ? "id" : "slug" })
      .select()
      .single();
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "promotion_addon.upsert",
      actor_id: context.userId,
      target_type: "promotion_addon",
      target_id: out.id,
      details: { slug: data.slug },
    });
    return mapAddon(out as Record<string, unknown>);
  });

export const adminDeleteAddon = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("promotion_addons").delete().eq("id", data.id);
    if (error) throw error;
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "content",
      action: "promotion_addon.delete",
      actor_id: context.userId,
      target_type: "promotion_addon",
      target_id: data.id,
    });
    return { ok: true };
  });

// ---------- User entitlements ----------

export type Entitlements = {
  tier: MembershipTier | null;
  activeBumps: Array<{ listing_id: string; addon_slug: string; ends_at: string }>;
};

export const getMyEntitlements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Entitlements> => {
    const [{ data: mem }, { data: bumps }] = await Promise.all([
      context.supabase
        .from("user_memberships")
        .select("*, membership_tiers(*)")
        .eq("user_id", context.userId)
        .maybeSingle(),
      context.supabase
        .from("listing_promotions")
        .select("listing_id, addon_slug, ends_at")
        .eq("user_id", context.userId)
        .gt("ends_at", new Date().toISOString()),
    ]);
    const tier = mem && (mem as Record<string, unknown>).membership_tiers
      ? mapTier((mem as Record<string, unknown>).membership_tiers as Record<string, unknown>)
      : null;
    return {
      tier,
      activeBumps: ((bumps ?? []) as Array<{ listing_id: string; addon_slug: string; ends_at: string }>),
    };
  });
