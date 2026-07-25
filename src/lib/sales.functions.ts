import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const rangeSchema = z.object({
  days: z.number().int().min(1).max(365).default(30),
});

export type SalesSummary = {
  totals: {
    clicks: number;
    conversions: number;
    revenueCents: number;
    conversionRate: number;
  };
  byDay: Array<{ day: string; clicks: number; conversions: number; revenueCents: number }>;
  byDomain: Array<{ domain: string; clicks: number; conversions: number; revenueCents: number }>;
  byUser: Array<{ user_id: string | null; email: string | null; display_name: string | null; clicks: number; conversions: number; revenueCents: number }>;
  recent: Array<{
    id: string;
    domain: string;
    registrar: string | null;
    user_id: string | null;
    email: string | null;
    converted: boolean;
    amount_cents: number | null;
    currency: string | null;
    external_ref: string | null;
    created_at: string;
    converted_at: string | null;
  }>;
};

async function assertAdmin(context: { supabase: import("@supabase/supabase-js").SupabaseClient; userId: string }) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

export const getSalesSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => rangeSchema.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<SalesSummary> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const since = new Date(Date.now() - data.days * 86400_000).toISOString();

    const { data: rows, error } = await supabaseAdmin
      .from("drop_clicks")
      .select("id, user_id, domain, registrar, converted, conversion_amount_cents, conversion_currency, conversion_external_ref, converted_at, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const clicks = rows ?? [];

    // Resolve user profiles/emails
    const userIds = Array.from(new Set(clicks.map((c) => c.user_id).filter((v): v is string => !!v)));
    const profiles = new Map<string, { display_name: string | null; email: string | null }>();
    if (userIds.length) {
      const { data: profs } = await supabaseAdmin
        .from("profiles")
        .select("id, display_name")
        .in("id", userIds);
      for (const p of profs ?? []) profiles.set(p.id, { display_name: p.display_name ?? null, email: null });
      // Emails via admin auth
      await Promise.all(
        userIds.map(async (uid) => {
          try {
            const { data: u } = await supabaseAdmin.auth.admin.getUserById(uid);
            const cur = profiles.get(uid) ?? { display_name: null, email: null };
            profiles.set(uid, { ...cur, email: u.user?.email ?? null });
          } catch {
            /* ignore */
          }
        }),
      );
    }

    const byDayMap = new Map<string, { clicks: number; conversions: number; revenueCents: number }>();
    const byDomainMap = new Map<string, { clicks: number; conversions: number; revenueCents: number }>();
    const byUserMap = new Map<string, { clicks: number; conversions: number; revenueCents: number }>();
    let totalConversions = 0;
    let totalRevenue = 0;

    for (const c of clicks) {
      const day = c.created_at.slice(0, 10);
      const amt = c.conversion_amount_cents ?? 0;
      const conv = c.converted ? 1 : 0;
      totalConversions += conv;
      totalRevenue += amt;

      const d = byDayMap.get(day) ?? { clicks: 0, conversions: 0, revenueCents: 0 };
      d.clicks++; d.conversions += conv; d.revenueCents += amt;
      byDayMap.set(day, d);

      const dom = byDomainMap.get(c.domain) ?? { clicks: 0, conversions: 0, revenueCents: 0 };
      dom.clicks++; dom.conversions += conv; dom.revenueCents += amt;
      byDomainMap.set(c.domain, dom);

      const uk = c.user_id ?? "__anon";
      const u = byUserMap.get(uk) ?? { clicks: 0, conversions: 0, revenueCents: 0 };
      u.clicks++; u.conversions += conv; u.revenueCents += amt;
      byUserMap.set(uk, u);
    }

    const byDay = Array.from(byDayMap.entries())
      .map(([day, v]) => ({ day, ...v }))
      .sort((a, b) => a.day.localeCompare(b.day));

    const byDomain = Array.from(byDomainMap.entries())
      .map(([domain, v]) => ({ domain, ...v }))
      .sort((a, b) => b.conversions - a.conversions || b.clicks - a.clicks)
      .slice(0, 50);

    const byUser = Array.from(byUserMap.entries())
      .map(([uid, v]) => {
        const isAnon = uid === "__anon";
        const p = isAnon ? null : profiles.get(uid);
        return {
          user_id: isAnon ? null : uid,
          email: p?.email ?? null,
          display_name: p?.display_name ?? (isAnon ? "Anonymous" : null),
          ...v,
        };
      })
      .sort((a, b) => b.conversions - a.conversions || b.clicks - a.clicks)
      .slice(0, 50);

    const recent = clicks.slice(0, 100).map((c) => ({
      id: c.id,
      domain: c.domain,
      registrar: c.registrar,
      user_id: c.user_id,
      email: c.user_id ? profiles.get(c.user_id)?.email ?? null : null,
      converted: c.converted,
      amount_cents: c.conversion_amount_cents,
      currency: c.conversion_currency,
      external_ref: c.conversion_external_ref,
      created_at: c.created_at,
      converted_at: c.converted_at,
    }));

    return {
      totals: {
        clicks: clicks.length,
        conversions: totalConversions,
        revenueCents: totalRevenue,
        conversionRate: clicks.length ? totalConversions / clicks.length : 0,
      },
      byDay,
      byDomain,
      byUser,
      recent,
    };
  });

const domainDetailSchema = z.object({
  domain: z.string().min(1).max(253),
  days: z.number().int().min(1).max(365).default(90),
});

export type DomainSalesDetail = {
  domain: string;
  days: number;
  totals: {
    clicks: number;
    conversions: number;
    revenueCents: number;
    conversionRate: number;
  };
  byDay: Array<{ day: string; clicks: number; conversions: number; revenueCents: number }>;
  clicks: Array<{
    id: string;
    user_id: string | null;
    email: string | null;
    display_name: string | null;
    registrar: string | null;
    referrer: string | null;
    target_url: string | null;
    converted: boolean;
    conversion_amount_cents: number | null;
    conversion_currency: string | null;
    conversion_external_ref: string | null;
    converted_at: string | null;
    created_at: string;
  }>;
  postbacks: Array<{
    id: string;
    created_at: string;
    sid: string | null;
    registrar: string | null;
    external_ref: string | null;
    amount_cents: number | null;
    currency: string | null;
    status: string | null;
    error: string | null;
    http_status: number | null;
    matched_count: number | null;
    idempotency_key: string | null;
  }>;
};

export const getDomainSalesDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => domainDetailSchema.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<DomainSalesDetail> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const domain = data.domain.toLowerCase();

    const { data: clicks, error } = await supabaseAdmin
      .from("drop_clicks")
      .select("id, user_id, registrar, referrer, target_url, converted, conversion_amount_cents, conversion_currency, conversion_external_ref, converted_at, created_at")
      .eq("domain", domain)
      .gte("created_at", since)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const rows = clicks ?? [];
    const clickIds = rows.map((r) => r.id);

    // Resolve users
    const userIds = Array.from(new Set(rows.map((r) => r.user_id).filter((v): v is string => !!v)));
    const profiles = new Map<string, { display_name: string | null; email: string | null }>();
    if (userIds.length) {
      const { data: profs } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", userIds);
      for (const p of profs ?? []) profiles.set(p.id, { display_name: p.display_name ?? null, email: null });
      await Promise.all(
        userIds.map(async (uid) => {
          try {
            const { data: u } = await supabaseAdmin.auth.admin.getUserById(uid);
            const cur = profiles.get(uid) ?? { display_name: null, email: null };
            profiles.set(uid, { ...cur, email: u.user?.email ?? null });
          } catch { /* ignore */ }
        }),
      );
    }

    // Postbacks: fetch by sid IN click_ids
    let postbacks: DomainSalesDetail["postbacks"] = [];
    if (clickIds.length) {
      const { data: logs } = await supabaseAdmin
        .from("affiliate_postback_logs")
        .select("id, created_at, sid, registrar, external_ref, amount_cents, currency, status, error, http_status, matched_count, idempotency_key")
        .in("sid", clickIds)
        .order("created_at", { ascending: false })
        .limit(500);
      postbacks = (logs ?? []).map((l) => ({ ...l })) as DomainSalesDetail["postbacks"];
    }

    // Aggregate by day
    const byDayMap = new Map<string, { clicks: number; conversions: number; revenueCents: number }>();
    let totalConversions = 0;
    let totalRevenue = 0;
    for (const c of rows) {
      const day = c.created_at.slice(0, 10);
      const amt = c.conversion_amount_cents ?? 0;
      const conv = c.converted ? 1 : 0;
      totalConversions += conv;
      totalRevenue += amt;
      const d = byDayMap.get(day) ?? { clicks: 0, conversions: 0, revenueCents: 0 };
      d.clicks++; d.conversions += conv; d.revenueCents += amt;
      byDayMap.set(day, d);
    }
    const byDay = Array.from(byDayMap.entries())
      .map(([day, v]) => ({ day, ...v }))
      .sort((a, b) => a.day.localeCompare(b.day));

    return {
      domain,
      days: data.days,
      totals: {
        clicks: rows.length,
        conversions: totalConversions,
        revenueCents: totalRevenue,
        conversionRate: rows.length ? totalConversions / rows.length : 0,
      },
      byDay,
      clicks: rows.map((c) => {
        const p = c.user_id ? profiles.get(c.user_id) : null;
        return {
          id: c.id,
          user_id: c.user_id,
          email: p?.email ?? null,
          display_name: p?.display_name ?? null,
          registrar: c.registrar,
          referrer: c.referrer,
          target_url: c.target_url,
          converted: c.converted,
          conversion_amount_cents: c.conversion_amount_cents,
          conversion_currency: c.conversion_currency,
          conversion_external_ref: c.conversion_external_ref,
          converted_at: c.converted_at,
          created_at: c.created_at,
        };
      }),
      postbacks,
    };
  });
