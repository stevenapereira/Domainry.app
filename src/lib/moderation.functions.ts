import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/require-admin";


export type ContentFlag = {
  id: string;
  content_type: "message" | "offer" | "listing" | "profile";
  content_id: string;
  user_id: string | null;
  reasons: string[];
  score: number;
  snippet: string | null;
  status: "pending" | "approved" | "removed";
  created_at: string;
};

export const listContentFlags = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { status?: "pending" | "approved" | "removed" }) =>
    z.object({ status: z.enum(["pending", "approved", "removed"]).optional() }).parse(data),
  )
  .handler(async ({ context, data }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    let query = context.supabase.from("content_flags").select("*").order("created_at", { ascending: false }).limit(200);
    if (data.status) query = query.eq("status", data.status);
    const { data: rows, error } = await query;
    if (error) throw error;
    return { flags: (rows ?? []) as ContentFlag[] };
  });

export const resolveContentFlag = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: { id: string; status: "approved" | "removed" }) =>
    z.object({ id: z.string().uuid(), status: z.enum(["approved", "removed"]) }).parse(data),
  )
  .handler(async ({ context, data }) => {
    const { error } = await context.supabase

      .from("content_flags")
      .update({ status: data.status, reviewed_by: context.userId, reviewed_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

export type ModerationStats = {
  daily: { day: string; pending: number; approved: number; removed: number }[];
  topUsers: { user_id: string; display_name: string | null; flags: number; total_score: number; removed: number }[];
  topIdentifiers: { identifier: string; action: string; hits: number }[];
  scoreBuckets: { bucket: string; count: number }[];
  topReasons: { reason: string; count: number }[];
  totals: { pending: number; approved: number; removed: number; last24h: number };
};

export const getModerationStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { days?: number }) => z.object({ days: z.number().int().min(1).max(90).optional() }).parse(data))
  .handler(async ({ context, data }): Promise<ModerationStats> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const days = data.days ?? 30;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    const { data: flags, error } = await context.supabase
      .from("content_flags")
      .select("id, user_id, score, reasons, status, created_at")
      .gte("created_at", since);
    if (error) throw error;

    const byDay = new Map<string, { pending: number; approved: number; removed: number }>();
    const userAgg = new Map<string, { flags: number; total_score: number; removed: number }>();
    const reasonAgg = new Map<string, number>();
    const buckets: Record<string, number> = { "0-4": 0, "5-9": 0, "10-14": 0, "15-19": 0, "20+": 0 };
    const totals = { pending: 0, approved: 0, removed: 0, last24h: 0 };
    const cutoff24 = Date.now() - 86400_000;

    for (const f of flags ?? []) {
      const day = (f.created_at as string).slice(0, 10);
      const bd = byDay.get(day) ?? { pending: 0, approved: 0, removed: 0 };
      const status = ((f.status as string) ?? "pending") as "pending" | "approved" | "removed";
      bd[status] = (bd[status] ?? 0) + 1;
      byDay.set(day, bd);
      totals[status] = (totals[status] ?? 0) + 1;
      if (new Date(f.created_at as string).getTime() >= cutoff24) totals.last24h++;
      if (f.user_id) {
        const u = userAgg.get(f.user_id as string) ?? { flags: 0, total_score: 0, removed: 0 };
        u.flags++;
        u.total_score += (f.score as number) ?? 0;
        if (status === "removed") u.removed++;
        userAgg.set(f.user_id as string, u);
      }
      for (const r of (f.reasons as string[]) ?? []) reasonAgg.set(r, (reasonAgg.get(r) ?? 0) + 1);
      const s = (f.score as number) ?? 0;
      const b = s >= 20 ? "20+" : s >= 15 ? "15-19" : s >= 10 ? "10-14" : s >= 5 ? "5-9" : "0-4";
      buckets[b]++;
    }

    const topUserIds = [...userAgg.entries()]
      .sort((a, b) => b[1].total_score - a[1].total_score)
      .slice(0, 10)
      .map(([id]) => id);
    const nameMap = new Map<string, string | null>();
    if (topUserIds.length) {
      const { data: profs } = await context.supabase
        .from("profiles")
        .select("id, display_name")
        .in("id", topUserIds);
      for (const p of profs ?? []) nameMap.set(p.id as string, (p.display_name as string) ?? null);
    }
    const topUsers = topUserIds.map((id) => ({
      user_id: id,
      display_name: nameMap.get(id) ?? null,
      ...userAgg.get(id)!,
    }));

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rl } = await supabaseAdmin
      .from("rate_limits")
      .select("identifier, action, count, window_start")
      .gte("window_start", since)
      .order("count", { ascending: false })
      .limit(500);
    const idAgg = new Map<string, { identifier: string; action: string; hits: number }>();
    for (const r of rl ?? []) {
      const key = `${r.identifier}|${r.action}`;
      const cur = idAgg.get(key) ?? { identifier: r.identifier as string, action: r.action as string, hits: 0 };
      cur.hits += (r.count as number) ?? 0;
      idAgg.set(key, cur);
    }
    const topIdentifiers = [...idAgg.values()].sort((a, b) => b.hits - a.hits).slice(0, 15);

    const daily = [...byDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, v]) => ({ day, ...v }));
    const scoreBuckets = Object.entries(buckets).map(([bucket, count]) => ({ bucket, count }));
    const topReasons = [...reasonAgg.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([reason, count]) => ({ reason, count }));

    return { daily, topUsers, topIdentifiers, scoreBuckets, topReasons, totals };
  });

export type ModerationListing = {
  id: string;
  domain: string;
  slug: string;
  seller_id: string;
  seller_name: string | null;
  status: string;
  listing_type: string;
  verification: string;
  description: string | null;
  category: string | null;
  moderation_score: number | null;
  pending_moderation: boolean;
  moderation_notes: string | null;
  moderation_reviewed_at: string | null;
  created_at: string;
  flags: { id: string; score: number; reasons: string[]; snippet: string | null; created_at: string; status: string }[];
};

export const listModerationListings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { scope?: "quarantined" | "flagged" | "all" }) =>
    z.object({ scope: z.enum(["quarantined", "flagged", "all"]).optional() }).parse(data ?? {}),
  )
  .handler(async ({ context, data }): Promise<{ listings: ModerationListing[] }> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const scope = data.scope ?? "quarantined";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("listings")
      .select(
        "id, domain, slug, seller_id, status, listing_type, verification, description, category, moderation_score, pending_moderation, moderation_notes, moderation_reviewed_at, created_at",
      )
      .order("moderation_score", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200);
    if (scope === "quarantined") q = q.eq("pending_moderation", true);
    else if (scope === "flagged") q = q.gte("moderation_score", 5);
    const { data: rows, error } = await q;
    if (error) throw error;
    const listings = rows ?? [];
    if (listings.length === 0) return { listings: [] };

    const sellerIds = [...new Set(listings.map((l) => l.seller_id as string))];
    const listingIds = listings.map((l) => l.id as string);
    const [{ data: profiles }, { data: flags }] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, display_name").in("id", sellerIds),
      supabaseAdmin
        .from("content_flags")
        .select("id, content_id, score, reasons, snippet, created_at, status")
        .eq("content_type", "listing")
        .in("content_id", listingIds)
        .order("created_at", { ascending: false }),
    ]);
    const nameMap = new Map<string, string | null>();
    for (const p of profiles ?? []) nameMap.set(p.id as string, (p.display_name as string) ?? null);
    const flagMap = new Map<string, ModerationListing["flags"]>();
    for (const f of flags ?? []) {
      const arr = flagMap.get(f.content_id as string) ?? [];
      arr.push({
        id: f.id as string,
        score: (f.score as number) ?? 0,
        reasons: (f.reasons as string[]) ?? [],
        snippet: (f.snippet as string) ?? null,
        created_at: f.created_at as string,
        status: (f.status as string) ?? "pending",
      });
      flagMap.set(f.content_id as string, arr);
    }

    return {
      listings: listings.map((l) => ({
        id: l.id as string,
        domain: l.domain as string,
        slug: l.slug as string,
        seller_id: l.seller_id as string,
        seller_name: nameMap.get(l.seller_id as string) ?? null,
        status: l.status as string,
        listing_type: l.listing_type as string,
        verification: l.verification as string,
        description: (l.description as string) ?? null,
        category: (l.category as string) ?? null,
        moderation_score: (l.moderation_score as number) ?? null,
        pending_moderation: (l.pending_moderation as boolean) ?? false,
        moderation_notes: (l.moderation_notes as string) ?? null,
        moderation_reviewed_at: (l.moderation_reviewed_at as string) ?? null,
        created_at: l.created_at as string,
        flags: flagMap.get(l.id as string) ?? [],
      })),
    };
  });

export const reviewListing = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((data: { id: string; action: "clear" | "reject"; notes?: string }) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["clear", "reject"]),
        notes: z.string().max(2000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {


    const patch: {
      moderation_notes: string | null;
      moderation_reviewed_at: string;
      moderation_reviewed_by: string;
      pending_moderation: boolean;
      status?: "archived";
    } = {
      moderation_notes: data.notes ?? null,
      moderation_reviewed_at: new Date().toISOString(),
      moderation_reviewed_by: context.userId,
      pending_moderation: false,
    };
    if (data.action === "reject") patch.status = "archived";

    const { error } = await context.supabase.from("listings").update(patch).eq("id", data.id);
    if (error) throw error;

    // Resolve any pending flags tied to this listing
    await context.supabase
      .from("content_flags")
      .update({
        status: data.action === "clear" ? "approved" : "removed",
        reviewed_by: context.userId,
        reviewed_at: new Date().toISOString(),
      })
      .eq("content_type", "listing")
      .eq("content_id", data.id)
      .eq("status", "pending");

    return { ok: true };
  });
