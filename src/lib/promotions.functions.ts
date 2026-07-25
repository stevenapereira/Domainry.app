import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createStripeClient, getStripeErrorMessage, type StripeEnv } from "@/lib/stripe.server";

export type BoostExtension = {
  at: string;
  added_days?: number;
  previous_ends_at?: string;
  new_ends_at?: string;
  amount_cents?: number;
};

export type BoostHistoryEntry = {
  id: string;
  addon_slug: string;
  addon_name: string | null;
  addon_description: string | null;
  listing_id: string;
  listing_domain: string | null;
  listing_slug: string | null;
  listing_status: string | null;
  listing_type: string | null;
  listing_price_usd: number | null;
  starts_at: string;
  ends_at: string;
  created_at: string;
  amount_cents: number | null;
  environment: string;
  active: boolean;
  extensions: BoostExtension[];
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
};

export type BoostHistoryPage = {
  entries: BoostHistoryEntry[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  activeCount: number;
};

export type BoostHistoryStatus = "all" | "active" | "expired";

export const listMyBoostHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).optional(),
        status: z.enum(["all", "active", "expired"]).optional(),
      })
      .parse(raw ?? {})
  )
  .handler(async ({ context, data }): Promise<BoostHistoryPage> => {
    const limit = data.limit ?? 10;
    const offset = data.offset ?? 0;
    const status: BoostHistoryStatus = data.status ?? "all";
    const nowIso = new Date().toISOString();

    let pageQuery = context.supabase
      .from("listing_promotions")
      .select(
        "id, addon_slug, listing_id, starts_at, ends_at, created_at, metadata, environment, stripe_session_id, listings:listing_id(domain, slug, status, listing_type, buy_price, monthly_price)",
        { count: "exact" }
      )
      .eq("user_id", context.userId);
    if (status === "active") pageQuery = pageQuery.gt("ends_at", nowIso);
    else if (status === "expired") pageQuery = pageQuery.lte("ends_at", nowIso);
    pageQuery = pageQuery
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    const [pageRes, activeRes] = await Promise.all([
      pageQuery,
      context.supabase
        .from("listing_promotions")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId)
        .gt("ends_at", nowIso),
    ]);
    if (pageRes.error) throw new Error(pageRes.error.message);
    if (activeRes.error) throw new Error(activeRes.error.message);
    const rows = (pageRes.data ?? []) as Array<{
      id: string;
      addon_slug: string;
      listing_id: string;
      starts_at: string;
      ends_at: string;
      created_at: string;
      metadata: Record<string, unknown> | null;
      environment: string;
      stripe_session_id: string | null;
      listings: {
        domain: string | null;
        slug: string | null;
        status: string | null;
        listing_type: string | null;
        buy_price: number | null;
        monthly_price: number | null;
      } | null;
    }>;
    const slugs = Array.from(new Set(rows.map((r) => r.addon_slug)));
    const addonMap = new Map<string, { name: string; description: string | null }>();
    if (slugs.length) {
      const { data: addons } = await context.supabase
        .from("promotion_addons")
        .select("slug, name, description")
        .in("slug", slugs);
      for (const a of addons ?? []) addonMap.set(a.slug, { name: a.name, description: a.description ?? null });
    }
    const now = Date.now();
    const entries: BoostHistoryEntry[] = rows.map((r) => {
      const addon = addonMap.get(r.addon_slug);
      const rawExts = Array.isArray(r.metadata?.extensions) ? (r.metadata!.extensions as unknown[]) : [];
      const extensions: BoostExtension[] = rawExts
        .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
        .map((e) => ({
          at: typeof e.at === "string" ? e.at : "",
          added_days: typeof e.added_days === "number" ? e.added_days : undefined,
          previous_ends_at: typeof e.previous_ends_at === "string" ? e.previous_ends_at : undefined,
          new_ends_at: typeof e.new_ends_at === "string" ? e.new_ends_at : undefined,
          amount_cents: typeof e.amount_cents === "number" ? e.amount_cents : undefined,
        }));
      return {
        id: r.id,
        addon_slug: r.addon_slug,
        addon_name: addon?.name ?? null,
        addon_description: addon?.description ?? null,
        listing_id: r.listing_id,
        listing_domain: r.listings?.domain ?? null,
        listing_slug: r.listings?.slug ?? null,
        listing_status: r.listings?.status ?? null,
        listing_type: r.listings?.listing_type ?? null,
        listing_price_usd: r.listings?.buy_price ?? r.listings?.monthly_price ?? null,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        created_at: r.created_at,
        amount_cents:
          typeof r.metadata?.amount_cents === "number" ? (r.metadata.amount_cents as number) : null,
        environment: r.environment,
        active: new Date(r.ends_at).getTime() > now,
        extensions,
        stripe_session_id: r.stripe_session_id ?? null,
        stripe_payment_intent:
          typeof r.metadata?.payment_intent === "string"
            ? (r.metadata.payment_intent as string)
            : null,
      };
    });
    const total = pageRes.count ?? entries.length;
    const consumed = offset + entries.length;
    return {
      entries,
      total,
      offset,
      limit,
      nextOffset: consumed < total ? consumed : null,
      activeCount: activeRes.count ?? 0,
    };
  });

type CheckoutResult = { clientSecret: string } | { error: string };

export type AffectedListingRow = {
  promotion_id: string;
  listing_id: string;
  listing_domain: string | null;
  listing_slug: string | null;
  listing_status: string | null;
  listing_type: string | null;
  listing_price_usd: number | null;
  starts_at: string;
  ends_at: string;
  active: boolean;
};

export type AffectedListingsPage = {
  rows: AffectedListingRow[];
  total: number;
  addon_slug: string;
};

export const listMyAffectedListingsForAddon = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        addon_slug: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(raw)
  )
  .handler(async ({ context, data }): Promise<AffectedListingsPage> => {
    const limit = data.limit ?? 25;
    const { data: rows, count, error } = await context.supabase
      .from("listing_promotions")
      .select(
        "id, listing_id, starts_at, ends_at, listings:listing_id(domain, slug, status, listing_type, buy_price, monthly_price)",
        { count: "exact" }
      )
      .eq("user_id", context.userId)
      .eq("addon_slug", data.addon_slug)
      .order("ends_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    const now = Date.now();
    const mapped: AffectedListingRow[] = (rows ?? []).map((r) => {
      const l = (r as { listings: { domain: string | null; slug: string | null; status: string | null; listing_type: string | null; buy_price: number | null; monthly_price: number | null } | null }).listings;
      return {
        promotion_id: r.id,
        listing_id: r.listing_id,
        listing_domain: l?.domain ?? null,
        listing_slug: l?.slug ?? null,
        listing_status: l?.status ?? null,
        listing_type: l?.listing_type ?? null,
        listing_price_usd: l?.buy_price ?? l?.monthly_price ?? null,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        active: new Date(r.ends_at).getTime() > now,
      };
    });
    return { rows: mapped, total: count ?? mapped.length, addon_slug: data.addon_slug };
  });


export type PromotionAnalyticsRow = {
  addon_slug: string;
  addon_name: string | null;
  price_cents: number | null;
  active_count: number;
  total_conversions: number;
  conversions_30d: number;
  revenue_cents_total: number;
  revenue_cents_30d: number;
};

export type PromotionAnalyticsSummary = {
  rows: PromotionAnalyticsRow[];
  totals: {
    active: number;
    conversions: number;
    conversions_30d: number;
    revenue_cents: number;
    revenue_cents_30d: number;
  };
};

export const adminPromotionAnalytics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PromotionAnalyticsSummary> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: promos, error: pErr }, { data: addons, error: aErr }] = await Promise.all([
      supabaseAdmin
        .from("listing_promotions")
        .select("addon_slug, ends_at, created_at, metadata"),
      supabaseAdmin
        .from("promotion_addons")
        .select("slug, name, price_cents, sort_order")
        .order("sort_order", { ascending: true }),
    ]);
    if (pErr) throw new Error(pErr.message);
    if (aErr) throw new Error(aErr.message);

    const now = Date.now();
    const cutoff = now - 30 * 24 * 60 * 60 * 1000;
    const byAddon = new Map<string, PromotionAnalyticsRow>();
    const priceBySlug = new Map<string, { name: string | null; price_cents: number | null }>();
    for (const a of addons ?? []) priceBySlug.set(a.slug, { name: a.name, price_cents: a.price_cents });

    const ensure = (slug: string): PromotionAnalyticsRow => {
      let r = byAddon.get(slug);
      if (!r) {
        const meta = priceBySlug.get(slug);
        r = {
          addon_slug: slug,
          addon_name: meta?.name ?? null,
          price_cents: meta?.price_cents ?? null,
          active_count: 0,
          total_conversions: 0,
          conversions_30d: 0,
          revenue_cents_total: 0,
          revenue_cents_30d: 0,
        };
        byAddon.set(slug, r);
      }
      return r;
    };

    for (const p of (promos ?? []) as Array<{
      addon_slug: string;
      ends_at: string;
      created_at: string;
      metadata: Record<string, unknown> | null;
    }>) {
      const row = ensure(p.addon_slug);
      row.total_conversions += 1;
      if (new Date(p.ends_at).getTime() > now) row.active_count += 1;
      const created = new Date(p.created_at).getTime();
      const amt =
        typeof p.metadata?.amount_cents === "number"
          ? (p.metadata.amount_cents as number)
          : row.price_cents ?? 0;
      row.revenue_cents_total += amt;
      if (created >= cutoff) {
        row.conversions_30d += 1;
        row.revenue_cents_30d += amt;
      }
    }

    for (const a of addons ?? []) ensure(a.slug);

    const rows = Array.from(byAddon.values()).sort((a, b) => b.total_conversions - a.total_conversions);
    const totals = rows.reduce(
      (acc, r) => {
        acc.active += r.active_count;
        acc.conversions += r.total_conversions;
        acc.conversions_30d += r.conversions_30d;
        acc.revenue_cents += r.revenue_cents_total;
        acc.revenue_cents_30d += r.revenue_cents_30d;
        return acc;
      },
      { active: 0, conversions: 0, conversions_30d: 0, revenue_cents: 0, revenue_cents_30d: 0 },
    );

    return { rows, totals };
  });


export type PromotionConversionRow = {
  id: string;
  addon_slug: string;
  listing_id: string | null;
  listing_domain: string | null;
  listing_slug: string | null;
  user_id: string | null;
  user_email: string | null;
  user_display_name: string | null;
  created_at: string;
  starts_at: string;
  ends_at: string;
  amount_cents: number | null;
  environment: string;
  active: boolean;
  stripe_session_id: string | null;
};

export const adminPromotionConversions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z
      .object({
        addon_slug: z.string().min(1).max(80),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      })
      .parse(raw)
  )
  .handler(async ({ context, data }): Promise<{ rows: PromotionConversionRow[]; total: number; limit: number; offset: number; nextOffset: number | null }> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const limit = data.limit ?? 25;
    const offset = data.offset ?? 0;

    const { data: rowsRaw, error, count } = await supabaseAdmin
      .from("listing_promotions")
      .select(
        "id, addon_slug, listing_id, user_id, created_at, starts_at, ends_at, environment, stripe_session_id, metadata, listings:listing_id(domain, slug)",
        { count: "exact" },
      )
      .eq("addon_slug", data.addon_slug)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) throw new Error(error.message);

    const userIds = Array.from(
      new Set((rowsRaw ?? []).map((r) => r.user_id).filter((v): v is string => !!v)),
    );
    const profileById = new Map<string, { display_name: string | null }>();
    const emailById = new Map<string, string | null>();
    if (userIds.length) {
      const { data: profs } = await supabaseAdmin
        .from("profiles")
        .select("id, display_name")
        .in("id", userIds);
      for (const p of profs ?? []) profileById.set(p.id, { display_name: p.display_name ?? null });
      await Promise.all(
        userIds.map(async (uid) => {
          try {
            const { data: u } = await supabaseAdmin.auth.admin.getUserById(uid);
            emailById.set(uid, u?.user?.email ?? null);
          } catch {
            emailById.set(uid, null);
          }
        }),
      );
    }

    const now = Date.now();
    const rows: PromotionConversionRow[] = (rowsRaw ?? []).map((r) => {
      const listing = (r as { listings?: { domain?: string | null; slug?: string | null } | null }).listings ?? null;
      const meta = (r.metadata ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        addon_slug: r.addon_slug,
        listing_id: r.listing_id ?? null,
        listing_domain: listing?.domain ?? null,
        listing_slug: listing?.slug ?? null,
        user_id: r.user_id ?? null,
        user_email: r.user_id ? emailById.get(r.user_id) ?? null : null,
        user_display_name: r.user_id ? profileById.get(r.user_id)?.display_name ?? null : null,
        created_at: r.created_at,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        amount_cents: typeof meta.amount_cents === "number" ? (meta.amount_cents as number) : null,
        environment: r.environment,
        active: new Date(r.ends_at).getTime() > now,
        stripe_session_id: r.stripe_session_id ?? null,
      };
    });

    const total = count ?? rows.length;
    const nextOffset = offset + rows.length < total ? offset + rows.length : null;
    return { rows, total, limit, offset, nextOffset };
  });



const startInput = z.object({
  addon_slug: z.string().min(1).max(80),
  listing_id: z.string().uuid(),
  environment: z.enum(["sandbox", "live"]),
  returnUrl: z.string().url(),
});

export const startPromotionCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => startInput.parse(d))
  .handler(async ({ data, context }): Promise<CheckoutResult> => {
    try {
      const { data: addon, error } = await context.supabase
        .from("promotion_addons")
        .select("*")
        .eq("slug", data.addon_slug)
        .eq("active", true)
        .maybeSingle();
      if (error || !addon) throw new Error("Add-on not found");

      // Verify listing ownership
      const { data: l } = await context.supabase
        .from("listings")
        .select("id, seller_id")
        .eq("id", data.listing_id)
        .maybeSingle();
      if (!l || l.seller_id !== context.userId) throw new Error("Listing not found");

      const { data: user } = await context.supabase.auth.getUser();
      const stripe = createStripeClient(data.environment as StripeEnv);
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        ui_mode: "embedded_page",
        return_url: data.returnUrl,
        ...(user.user?.email && { customer_email: user.user.email }),
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              product_data: { name: addon.name },
              unit_amount: Number(addon.price_cents),
            },
          },
        ],
        payment_intent_data: { description: addon.name },
        metadata: {
          kind: "promotion_addon",
          userId: context.userId,
          addon_slug: addon.slug,
          duration_days: String(addon.duration_days),
          ...(data.listing_id ? { listing_id: data.listing_id } : {}),
        },
      });

      return { clientSecret: session.client_secret ?? "" };
    } catch (err) {
      return { error: getStripeErrorMessage(err) };
    }
  });

const activateInput = z.object({
  session_id: z.string().min(1).max(200),
  environment: z.enum(["sandbox", "live"]),
});

export const activatePromotionFromSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => activateInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; already?: boolean; extended?: boolean; domain?: string | null; ends_at?: string; addon_name?: string | null; addon_slug?: string | null; error?: string }> => {
    try {
      const stripe = createStripeClient(data.environment as StripeEnv);
      const session = await stripe.checkout.sessions.retrieve(data.session_id);
      if (session.payment_status !== "paid") return { ok: false, error: "Payment not complete" };
      const md = (session.metadata ?? {}) as Record<string, string>;
      if (md.kind !== "promotion_addon") return { ok: false, error: "Not a promotion session" };
      if (md.userId !== context.userId) return { ok: false, error: "Session does not belong to you" };

      // Idempotent: check if already recorded
      const { data: existing } = await context.supabase
        .from("listing_promotions")
        .select("id, ends_at, addon_slug, listings:listing_id(domain)")
        .eq("stripe_session_id", data.session_id)
        .maybeSingle();
      if (existing) {
        const dom = (existing as { listings?: { domain?: string | null } | null }).listings?.domain ?? null;
        const { data: existAddon } = await context.supabase
          .from("promotion_addons")
          .select("name")
          .eq("slug", existing.addon_slug)
          .maybeSingle();
        return { ok: true, already: true, domain: dom, ends_at: existing.ends_at, addon_slug: existing.addon_slug, addon_name: existAddon?.name ?? existing.addon_slug };
      }

      const days = Math.max(1, Number(md.duration_days ?? 7));
      const now = new Date();
      const addMs = days * 24 * 60 * 60 * 1000;

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (!md.listing_id) return { ok: false, error: "Missing listing" };

      // Merge with existing active promotion of the same addon on this listing
      // instead of stacking duplicates. Extends ends_at by the purchased duration.
      const { data: activeSame } = await supabaseAdmin
        .from("listing_promotions")
        .select("id, ends_at, metadata")
        .eq("listing_id", md.listing_id)
        .eq("addon_slug", md.addon_slug)
        .gt("ends_at", now.toISOString())
        .order("ends_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      let extended = false;
      let finalEnds: string;
      if (activeSame?.id) {
        const base = new Date(activeSame.ends_at).getTime();
        finalEnds = new Date(base + addMs).toISOString();
        const prevMeta = (activeSame.metadata ?? {}) as Record<string, unknown>;
        const prevExt = Array.isArray((prevMeta as { extensions?: unknown }).extensions)
          ? ((prevMeta as { extensions: unknown[] }).extensions)
          : [];
        const newExtension = {
          session_id: data.session_id,
          payment_intent:
            typeof session.payment_intent === "string"
              ? session.payment_intent
              : session.payment_intent?.id ?? null,
          added_days: days,
          amount_cents: session.amount_total ?? 0,
          at: now.toISOString(),
        };

        const { error: updErr } = await supabaseAdmin
          .from("listing_promotions")
          .update({
            ends_at: finalEnds,
            metadata: JSON.parse(JSON.stringify({
              ...prevMeta,
              extensions: [...prevExt, newExtension],
            })),
          })
          .eq("id", activeSame.id);
        if (updErr) throw updErr;
        extended = true;
      } else {
        finalEnds = new Date(now.getTime() + addMs).toISOString();
        const { error: insErr } = await supabaseAdmin.from("listing_promotions").insert({
          user_id: context.userId,
          listing_id: md.listing_id,
          addon_slug: md.addon_slug,
          stripe_session_id: data.session_id,
          starts_at: now.toISOString(),
          ends_at: finalEnds,
          metadata: {
            amount_cents: session.amount_total ?? 0,
            payment_intent:
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id ?? null,
          },
        });
        if (insErr) throw insErr;
      }

      // Lookup listing + addon labels for the notification
      const { data: listingRow } = await supabaseAdmin
        .from("listings")
        .select("domain, slug")
        .eq("id", md.listing_id)
        .maybeSingle();
      const { data: addonRow } = await supabaseAdmin
        .from("promotion_addons")
        .select("name")
        .eq("slug", md.addon_slug)
        .maybeSingle();

      const domain = listingRow?.domain ?? null;
      const slug = listingRow?.slug ?? null;
      const addonName = addonRow?.name ?? md.addon_slug;
      const endsLabel = new Date(finalEnds).toLocaleString();
      const title = extended
        ? `Boost extended on ${domain ?? "your listing"}`
        : `Boost active on ${domain ?? "your listing"}`;
      const body = extended
        ? `${addonName} extended by ${days} day${days === 1 ? "" : "s"}. Now runs until ${endsLabel}.`
        : `${addonName} is live for ${days} day${days === 1 ? "" : "s"}. Runs until ${endsLabel}.`;

      // In-app notification (best-effort — do not fail activation if this errors)
      const { error: notifErr } = await supabaseAdmin.from("user_notifications").insert({
        user_id: context.userId,
        kind: "promotion_activated",
        title,
        body,
        link: slug ? `/listing/${slug}` : null,
        metadata: {
          listing_id: md.listing_id,
          addon_slug: md.addon_slug,
          duration_days: days,
          ends_at: finalEnds,
          extended,
          session_id: data.session_id,
        },
      });
      if (notifErr) console.error("[promotion.activate] notification insert failed", notifErr);

      const { writeAudit } = await import("@/lib/audit.server");
      await writeAudit({
        category: "payment",
        action: "promotion_addon.activated",
        actor_id: context.userId,
        target_type: "listing_promotion",
        target_id: md.listing_id ?? md.addon_slug,
        details: { addon_slug: md.addon_slug, duration_days: days, extended },
      });

      return { ok: true, extended, domain, ends_at: finalEnds, addon_name: addonName, addon_slug: md.addon_slug };
    } catch (err) {
      return { ok: false, error: getStripeErrorMessage(err) };
    }
  });

// ============================================================
// Admin: manage active/scheduled promotions
// ============================================================

export type AdminPromotionRow = {
  id: string;
  user_id: string;
  user_email: string | null;
  listing_id: string;
  listing_domain: string | null;
  listing_slug: string | null;
  addon_slug: string;
  addon_name: string | null;
  starts_at: string;
  ends_at: string;
  created_at: string;
  environment: string;
  amount_cents: number | null;
  paused: boolean;
  paused_at: string | null;
  remaining_ms: number | null;
  status: "scheduled" | "active" | "paused" | "ended";
  stripe_session_id: string | null;
};

async function requireAdmin(context: { supabase: { rpc: (...args: never[]) => unknown }; userId: string }): Promise<void> {
  const res = await (context.supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>)("has_role", { _user_id: context.userId, _role: "admin" });
  if (!res.data) throw new Error("Forbidden");
}

function computeStatus(r: {
  starts_at: string;
  ends_at: string;
  metadata: Record<string, unknown> | null;
}): "scheduled" | "active" | "paused" | "ended" {
  const now = Date.now();
  const paused = !!(r.metadata && (r.metadata as { paused?: boolean }).paused);
  if (paused) return "paused";
  const starts = new Date(r.starts_at).getTime();
  const ends = new Date(r.ends_at).getTime();
  if (starts > now) return "scheduled";
  if (ends <= now) return "ended";
  return "active";
}

const listInput = z.object({
  status: z.enum(["all", "active", "scheduled", "paused", "ended"]).default("all"),
  addon_slug: z.string().optional(),
  q: z.string().optional(),
  limit: z.number().int().min(1).max(500).default(200),
});

export const adminListPromotions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => listInput.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<AdminPromotionRow[]> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let query = supabaseAdmin
      .from("listing_promotions")
      .select("id, user_id, listing_id, addon_slug, starts_at, ends_at, created_at, environment, metadata, stripe_session_id, listings:listing_id(domain, slug)")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.addon_slug) query = query.eq("addon_slug", data.addon_slug);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);

    const raw = (rows ?? []) as Array<{
      id: string;
      user_id: string;
      listing_id: string;
      addon_slug: string;
      starts_at: string;
      ends_at: string;
      created_at: string;
      environment: string;
      metadata: Record<string, unknown> | null;
      stripe_session_id: string | null;
      listings: { domain: string | null; slug: string | null } | null;
    }>;

    // Enrich with addon names + user emails
    const slugs = Array.from(new Set(raw.map((r) => r.addon_slug)));
    const userIds = Array.from(new Set(raw.map((r) => r.user_id)));
    const [{ data: addons }, emails] = await Promise.all([
      slugs.length
        ? supabaseAdmin.from("promotion_addons").select("slug, name").in("slug", slugs)
        : Promise.resolve({ data: [] as { slug: string; name: string }[] }),
      (async () => {
        const map = new Map<string, string | null>();
        for (const id of userIds) {
          try {
            const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
            map.set(id, u.user?.email ?? null);
          } catch {
            map.set(id, null);
          }
        }
        return map;
      })(),
    ]);
    const addonMap = new Map<string, string>();
    for (const a of addons ?? []) addonMap.set(a.slug, a.name);

    const out: AdminPromotionRow[] = raw.map((r) => {
      const status = computeStatus(r);
      const meta = (r.metadata ?? {}) as {
        paused?: boolean;
        paused_at?: string;
        remaining_ms?: number;
        amount_cents?: number;
      };
      return {
        id: r.id,
        user_id: r.user_id,
        user_email: emails.get(r.user_id) ?? null,
        listing_id: r.listing_id,
        listing_domain: r.listings?.domain ?? null,
        listing_slug: r.listings?.slug ?? null,
        addon_slug: r.addon_slug,
        addon_name: addonMap.get(r.addon_slug) ?? null,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        created_at: r.created_at,
        environment: r.environment,
        amount_cents: typeof meta.amount_cents === "number" ? meta.amount_cents : null,
        paused: !!meta.paused,
        paused_at: meta.paused_at ?? null,
        remaining_ms: typeof meta.remaining_ms === "number" ? meta.remaining_ms : null,
        status,
        stripe_session_id: r.stripe_session_id,
      };
    });

    const filtered = data.status === "all" ? out : out.filter((r) => r.status === data.status);
    if (data.q) {
      const q = data.q.toLowerCase();
      return filtered.filter(
        (r) =>
          r.listing_domain?.toLowerCase().includes(q) ||
          r.user_email?.toLowerCase().includes(q) ||
          r.addon_slug.toLowerCase().includes(q),
      );
    }
    return filtered;
  });

const upsertInput = z.object({
  id: z.string().uuid().optional(),
  listing_id: z.string().uuid(),
  addon_slug: z.string().min(1).max(80),
  starts_at: z.string().min(1),
  ends_at: z.string().min(1),
  environment: z.enum(["sandbox", "live"]).default("sandbox"),
});

export const adminUpsertPromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => upsertInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string }> => {
    await requireAdmin(context);
    if (new Date(data.ends_at).getTime() <= new Date(data.starts_at).getTime()) {
      throw new Error("Ends must be after starts");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Resolve listing owner
    const { data: listing, error: lErr } = await supabaseAdmin
      .from("listings")
      .select("id, seller_id")
      .eq("id", data.listing_id)
      .maybeSingle();
    if (lErr) throw new Error(lErr.message);
    if (!listing) throw new Error("Listing not found");

    // Validate addon
    const { data: addon } = await supabaseAdmin
      .from("promotion_addons")
      .select("slug")
      .eq("slug", data.addon_slug)
      .maybeSingle();
    if (!addon) throw new Error("Add-on not found");

    let id = data.id;
    if (id) {
      const { error } = await supabaseAdmin
        .from("listing_promotions")
        .update({
          listing_id: data.listing_id,
          addon_slug: data.addon_slug,
          starts_at: data.starts_at,
          ends_at: data.ends_at,
          environment: data.environment,
        })
        .eq("id", id);
      if (error) throw new Error(error.message);
    } else {
      const { data: ins, error } = await supabaseAdmin
        .from("listing_promotions")
        .insert({
          user_id: listing.seller_id,
          listing_id: data.listing_id,
          addon_slug: data.addon_slug,
          starts_at: data.starts_at,
          ends_at: data.ends_at,
          environment: data.environment,
          metadata: { source: "admin_manual" },
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      id = ins.id;
    }

    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: data.id ? "promotion.updated" : "promotion.created",
      actor_id: context.userId,
      target_type: "listing_promotion",
      target_id: id!,
      details: { addon_slug: data.addon_slug, listing_id: data.listing_id, starts_at: data.starts_at, ends_at: data.ends_at },
    });
    return { ok: true, id: id! };
  });

const idInput = z.object({ id: z.string().uuid() });

export const adminDeletePromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => idInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("listing_promotions").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: "promotion.deleted",
      actor_id: context.userId,
      target_type: "listing_promotion",
      target_id: data.id,
    });
    return { ok: true };
  });

export const adminPausePromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => idInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error: rErr } = await supabaseAdmin
      .from("listing_promotions")
      .select("id, ends_at, metadata")
      .eq("id", data.id)
      .maybeSingle();
    if (rErr) throw new Error(rErr.message);
    if (!row) throw new Error("Not found");
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    if ((meta as { paused?: boolean }).paused) return { ok: true };
    const now = new Date();
    const remaining = Math.max(0, new Date(row.ends_at).getTime() - now.getTime());
    const { error } = await supabaseAdmin
      .from("listing_promotions")
      .update({
        ends_at: now.toISOString(),
        metadata: JSON.parse(JSON.stringify({
          ...meta,
          paused: true,
          paused_at: now.toISOString(),
          remaining_ms: remaining,
          original_ends_at: (meta as { original_ends_at?: string }).original_ends_at ?? row.ends_at,
        })),
      })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: "promotion.paused",
      actor_id: context.userId,
      target_type: "listing_promotion",
      target_id: data.id,
      details: { remaining_ms: remaining },
    });
    return { ok: true };
  });

export const adminResumePromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => idInput.parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true; ends_at: string }> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("listing_promotions")
      .select("id, metadata")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("Not found");
    const meta = (row.metadata ?? {}) as { paused?: boolean; remaining_ms?: number };
    if (!meta.paused) throw new Error("Not paused");
    const remaining = typeof meta.remaining_ms === "number" ? meta.remaining_ms : 0;
    const newEnds = new Date(Date.now() + remaining).toISOString();
    const nextMeta = { ...meta };
    delete (nextMeta as { paused?: boolean }).paused;
    delete (nextMeta as { paused_at?: string }).paused_at;
    delete (nextMeta as { remaining_ms?: number }).remaining_ms;
    const { error } = await supabaseAdmin
      .from("listing_promotions")
      .update({ ends_at: newEnds, metadata: JSON.parse(JSON.stringify(nextMeta)) })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    const { writeAudit } = await import("@/lib/audit.server");
    await writeAudit({
      category: "admin",
      action: "promotion.resumed",
      actor_id: context.userId,
      target_type: "listing_promotion",
      target_id: data.id,
      details: { new_ends_at: newEnds },
    });
    return { ok: true, ends_at: newEnds };
  });

export type PromotionLogEntry = {
  id: string;
  created_at: string;
  action: string;
  actor_id: string | null;
  actor_email: string | null;
  target_id: string | null;
  details: string | null;
};

const logsInput = z.object({
  target_id: z.string().optional(),
  limit: z.number().int().min(1).max(500).default(100),
});

export const adminListPromotionLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => logsInput.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<PromotionLogEntry[]> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let q = supabaseAdmin
      .from("audit_logs")
      .select("id, created_at, action, actor_id, actor_email, target_id, details")
      .or("action.like.promotion.%,action.like.promotion_addon.%")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.target_id) q = q.eq("target_id", data.target_id);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r) => ({
      id: r.id,
      created_at: r.created_at,
      action: r.action,
      actor_id: r.actor_id,
      actor_email: r.actor_email,
      target_id: r.target_id,
      details: r.details ? JSON.stringify(r.details) : null,
    }));
  });


