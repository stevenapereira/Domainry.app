import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { isValidAuctionStart, AUCTION_SCHEDULE_ERROR } from "./auction-schedule";
import { timezoneSchema } from "./timezone-schema";
import { assertFeatureEnabled } from "./feature-flags.functions";


function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

// ============ PUBLIC READS ============

export const listPublicListings = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z
      .object({
        type: z.enum(["buy", "rent", "auction", "sale"]).optional(),
        tld: z.union([z.string(), z.array(z.string())]).optional(),
        search: z.string().optional(),
        minPrice: z.number().nonnegative().optional(),
        maxPrice: z.number().positive().optional(),
        minLen: z.number().int().min(1).max(63).optional(),
        maxLen: z.number().int().min(1).max(63).optional(),
        premium: z.boolean().optional(),
        officialPremium: z.enum(["only", "exclude"]).optional(),
        categories: z
          .array(z.enum(["business", "brandable", "keyword", "short", "numeric", "tech"]))
          .optional(),
        availability: z.enum(["available", "all"]).default("available"),
        outcome: z
          .enum(["active", "sold", "ended_unsold", "rented", "pending", "any"])
          .optional(),
        listedWithin: z.enum(["24h", "7d", "30d", "all"]).optional(),
        sort: z
          .enum([
            "best_match",
            "newest",
            "price_asc",
            "price_desc",
            "buy_price_asc",
            "buy_price_desc",
            "monthly_price_asc",
            "monthly_price_desc",
            "ending_soon",
            "length_asc",
            "length_desc",
            "score_desc",
            "age_desc",
            "age_asc",
            "premium_first",
            "promotion_expiry_asc",
            "promotion_expiry_desc",
            "boosted_rank",
          ])
          .default("best_match"),
        promotedOnly: z.boolean().optional(),
        limit: z.number().min(1).max(60).default(24),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    let query = supabase
      .from("listings")
      .select(
        "id, seller_id, domain, tld, slug, listing_type, buy_price, monthly_price, min_rental_months, reserve_price, currency, description, category, featured, created_at, status",
      );

    // Outcome overrides the simpler "availability" toggle when set.
    if (data.outcome && data.outcome !== "any") {
      if (data.outcome === "active") query = query.eq("status", "active");
      else if (data.outcome === "sold") query = query.eq("status", "sold");
      else if (data.outcome === "rented") query = query.eq("status", "rented");
      else if (data.outcome === "pending") query = query.eq("status", "pending");
      else if (data.outcome === "ended_unsold") {
        // Ended-unsold cannot be inferred from listings.status alone (relisted
        // auctions revert to 'active'); include a broad status set and
        // narrow via auction state post-fetch.
        query = query.in("status", ["active", "archived"]);
      }
    } else if (data.availability === "available") {
      query = query.eq("status", "active");
    } else {
      query = query.in("status", ["active", "rented", "pending"]);
    }

    if (data.listedWithin && data.listedWithin !== "all") {
      const hours = data.listedWithin === "24h" ? 24 : data.listedWithin === "7d" ? 24 * 7 : 24 * 30;
      const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
      query = query.gte("created_at", since);
    }

    if (data.type === "sale") query = query.in("listing_type", ["buy", "rent"]);
    else if (data.type) query = query.eq("listing_type", data.type);
    if (data.tld) {
      const tlds = Array.isArray(data.tld) ? data.tld : [data.tld];
      if (tlds.length === 1) query = query.eq("tld", tlds[0]);
      else if (tlds.length > 1) query = query.in("tld", tlds);
    }
    if (data.search) query = query.ilike("domain", `%${data.search}%`);
    if (data.premium) query = query.eq("featured", true);

    // Price range applies to the primary price column for the listing type
    // (monthly_price for rentals, buy_price otherwise). Skip the filter when
    // no listing type is selected so both columns remain visible.
    const priceCol = data.type === "rent" ? "monthly_price" : "buy_price";
    if (data.type === "sale") {
      // Buy & Rent: match either buy_price or monthly_price so pure-rent
      // listings (buy_price null) aren't dropped by a buy-only range.
      if (data.minPrice != null) {
        query = query.or(
          `buy_price.gte.${data.minPrice},monthly_price.gte.${data.minPrice}`,
        );
      }
      if (data.maxPrice != null) {
        query = query.or(
          `buy_price.lte.${data.maxPrice},monthly_price.lte.${data.maxPrice}`,
        );
      }
    } else if (data.type) {
      if (data.minPrice != null) query = query.gte(priceCol, data.minPrice);
      if (data.maxPrice != null) query = query.lte(priceCol, data.maxPrice);
    } else if (data.maxPrice != null) {
      query = query.lte("buy_price", data.maxPrice);
    }

    const needsMetaPost =
      data.sort === "score_desc" ||
      data.sort === "age_desc" ||
      data.sort === "age_asc" ||
      data.sort === "premium_first" ||
      data.sort === "best_match" ||
      data.sort === "promotion_expiry_asc" ||
      data.sort === "promotion_expiry_desc" ||
      data.sort === "boosted_rank" ||
      data.promotedOnly === true ||
      data.officialPremium != null;
    const needsLenPost = data.minLen != null || data.maxLen != null ||
      data.sort === "length_asc" || data.sort === "length_desc";
    const needsCatPost = (data.categories?.length ?? 0) > 0;
    const needsPost = needsLenPost || needsMetaPost || needsCatPost;

    if (data.sort === "price_asc") query = query.order(priceCol, { ascending: true, nullsFirst: false });
    else if (data.sort === "price_desc") query = query.order(priceCol, { ascending: false, nullsFirst: false });
    else if (data.sort === "buy_price_asc") query = query.order("buy_price", { ascending: true, nullsFirst: false });
    else if (data.sort === "buy_price_desc") query = query.order("buy_price", { ascending: false, nullsFirst: false });
    else if (data.sort === "monthly_price_asc") query = query.order("monthly_price", { ascending: true, nullsFirst: false });
    else if (data.sort === "monthly_price_desc") query = query.order("monthly_price", { ascending: false, nullsFirst: false });
    else if (data.sort === "ending_soon") {
      // Only auction listings have a meaningful expiration; join and sort by ends_at.
      query = query.eq("listing_type", "auction").order("created_at", { ascending: true });
    }
    else if (data.sort === "premium_first") query = query.order("featured", { ascending: false }).order("created_at", { ascending: false });
    else query = query.order("created_at", { ascending: false });

    // When length filters/sorts or meta-based sorts apply, fetch a wider window
    // and post-process because PostgREST cannot filter/sort on computed
    // expressions or on joined dropped_domains fields.
    query = query.limit(needsPost ? Math.min(200, data.limit * 4) : data.limit);

    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);

    let listings = rows ?? [];
    if (needsLenPost) {
      const sldLen = (d: string) => (d.split(".")[0] ?? "").length;
      if (data.minLen != null) listings = listings.filter((l) => sldLen(l.domain) >= data.minLen!);
      if (data.maxLen != null) listings = listings.filter((l) => sldLen(l.domain) <= data.maxLen!);
      if (data.sort === "length_asc") listings.sort((a, b) => sldLen(a.domain) - sldLen(b.domain));
      else if (data.sort === "length_desc") listings.sort((a, b) => sldLen(b.domain) - sldLen(a.domain));
    }
    if (needsCatPost) {
      const { matchesAnyCategory } = await import("@/lib/listing-categories");
      listings = listings.filter((l) => matchesAnyCategory(l.domain, l.tld, data.categories!));
    }
    if (!needsMetaPost) {
      listings = listings.slice(0, data.limit);
    }

    // When multiple TLDs are selected, group results by TLD in the order the
    // caller listed them, preserving the chosen sort within each group.
    const tldFilter = Array.isArray(data.tld) ? data.tld : data.tld ? [data.tld] : [];
    if (tldFilter.length > 1) {
      const order = new Map(tldFilter.map((t, i) => [t, i]));
      listings = [...listings].sort((a, b) => {
        const ai = order.get(a.tld) ?? 999;
        const bi = order.get(b.tld) ?? 999;
        return ai - bi;
      });
    }

    // Reorder "Ending soon" by real auction end date (auctions live in a
    // separate table so we enrich + sort here).
    if (data.sort === "ending_soon" && listings.length > 0) {
      const ids = listings.map((l) => l.id);
      const { data: aucRows } = await supabase
        .from("auctions")
        .select("listing_id, ends_at")
        .in("listing_id", ids);
      const endsBy = new Map<string, number>();
      for (const r of aucRows ?? []) {
        if (r.ends_at) endsBy.set(r.listing_id, new Date(r.ends_at).getTime());
      }
      const now = Date.now();
      listings = [...listings].sort((a, b) => {
        const ae = endsBy.get(a.id) ?? Number.POSITIVE_INFINITY;
        const be = endsBy.get(b.id) ?? Number.POSITIVE_INFINITY;
        // Push already-ended auctions to the bottom.
        const aPast = ae < now ? 1 : 0;
        const bPast = be < now ? 1 : 0;
        if (aPast !== bPast) return aPast - bPast;
        return ae - be;
      });
    }





    // Attach favorites_count (saves) so cards can show social proof.
    const ids = listings.map((l) => l.id);
    const counts = new Map<string, number>();
    if (ids.length > 0) {
      const { data: countRows } = await supabase.rpc("get_favorites_counts", { p_listing_ids: ids });
      for (const r of countRows ?? []) counts.set(r.listing_id, Number(r.favorites_count));
    }

    // Enrich with drops/RDAP metadata (age, quality score, premium flag)
    // so Vault cards show the same at-a-glance signals as /drops.
    const domains = [...new Set(listings.map((l) => l.domain))];

    // On-demand RDAP: for marketplace domains that aren't in the drops
    // crawl, look up the registration date via rdap.org and cache it in
    // dropped_domains. Bounded per-request so slow registries don't stall
    // browse. Subsequent requests hit the cache and skip RDAP entirely.
    if (domains.length > 0) {
      try {
        const { ensureRegisteredAt } = await import("@/lib/domain-age.server");
        await ensureRegisteredAt(domains, { maxLookups: 12 });
      } catch (e) {
        console.warn("ensureRegisteredAt failed", (e as Error)?.message);
      }
    }

    const meta = new Map<
      string,
      {
        registered_at: string | null;
        score: number | null;
        is_dictionary_word: boolean | null;
        is_premium: boolean | null;
        premium_price_usd: number | null;
        source: string | null;
        registered_at_source: string | null;
        registered_at_fetched_at: string | null;
      }
    >();
    if (domains.length > 0) {
      const { data: dropRows } = await supabase
        .from("dropped_domains")
        .select("domain, registered_at, score, is_dictionary_word, is_premium, premium_price_usd, source, registered_at_source, registered_at_fetched_at")
        .in("domain", domains);
      for (const r of (dropRows ?? []) as Array<{
        domain: string;
        registered_at: string | null;
        score: number | null;
        is_dictionary_word: boolean | null;
        is_premium: boolean | null;
        premium_price_usd: number | null;
        source: string | null;
        registered_at_source: string | null;
        registered_at_fetched_at: string | null;
      }>) {
        meta.set(r.domain, {
          registered_at: r.registered_at,
          score: r.score,
          is_dictionary_word: r.is_dictionary_word,
          is_premium: r.is_premium,
          premium_price_usd: r.premium_price_usd,
          source: r.source,
          registered_at_source: r.registered_at_source,
          registered_at_fetched_at: r.registered_at_fetched_at,
        });
      }
    }

    let withCounts = listings.map((l) => {
      const m = meta.get(l.domain);
      return {
        ...l,
        favorites_count: counts.get(l.id) ?? 0,
        registered_at: m?.registered_at ?? null,
        drops_score: m?.score ?? null,
        is_dictionary_word: m?.is_dictionary_word ?? null,
        is_premium: m?.is_premium ?? false,
        premium_price_usd: m?.premium_price_usd ?? null,
        // Prefer the RDAP endpoint kind (authoritative vs rdap.org fallback)
        // when we have it; fall back to the import source label otherwise.
        age_source: m?.registered_at_source ?? m?.source ?? null,
        age_fetched_at: m?.registered_at_fetched_at ?? null,
      };
    });


    // Enrich auction listings with schedule + current bid so cards can render
    // the "Starts in / Lasts / Ends in" block and live countdowns without a
    // second round-trip.
    const auctionIds = withCounts.filter((l) => l.listing_type === "auction").map((l) => l.id);
    const auctionMetaByListing = new Map<string, { state: string | null; ended: boolean; reserve_met: boolean; reserve_price: number | null }>();
    let auctionEnrichmentOk = true;
    if (auctionIds.length > 0) {
      const { data: aucRows, error: aucErr } = await supabase
        .from("auctions")
        .select("listing_id, starts_at, ends_at, current_bid, starting_bid, bid_count, state, ended, reserve_met, reserve_price")
        .in("listing_id", auctionIds);
      if (aucErr) {
        // Fail loud: almost always a missing anon GRANT on public.auctions.
        // Do NOT silently filter — that would hide every auction card. Log
        // and fall through so cards still render (without schedule block).
        auctionEnrichmentOk = false;
        console.error("[marketplace.getListings] auctions enrichment failed", {
          message: aucErr.message,
          code: aucErr.code,
          hint: aucErr.hint,
          auctionIds: auctionIds.length,
        });
      }
      const byListing = new Map<string, { starts_at: string | null; ends_at: string | null; current_bid: number | null; bid_count: number }>();
      for (const r of aucRows ?? []) {
        byListing.set(r.listing_id, {
          starts_at: r.starts_at ?? null,
          ends_at: r.ends_at ?? null,
          current_bid: r.current_bid ?? r.starting_bid ?? null,
          bid_count: r.bid_count ?? 0,
        });
        auctionMetaByListing.set(r.listing_id, {
          state: r.state ?? null,
          ended: !!r.ended,
          reserve_met: !!r.reserve_met,
          reserve_price: r.reserve_price ?? null,
        });
      }
      withCounts = withCounts.map((l) => {
        if (l.listing_type !== "auction") return l;
        const a = byListing.get(l.id);
        return {
          ...l,
          auction_starts_at: a?.starts_at ?? null,
          auction_ends_at: a?.ends_at ?? null,
          auction_current_bid: a?.current_bid ?? null,
          auction_bid_count: a?.bid_count ?? 0,
        };
      });
    }

    // Drop auction-typed listings with no matching `auctions` row (broken/legacy
    // seed rows) so browse cards match /auctions. Only apply when enrichment
    // actually succeeded — otherwise a missing GRANT would nuke every auction
    // card instead of just degrading the schedule block.
    if (auctionEnrichmentOk) {
      withCounts = withCounts.filter(
        (l) => l.listing_type !== "auction" || auctionMetaByListing.has(l.id),
      );
    }

    // ---- Tier + promotion enforcement --------------------------------------
    // Hide listings whose seller's active tier has show_in_browse=false, and
    // sort listings with an active browse_bump promotion to the top.
    const sellerIds = [...new Set(withCounts.map((l) => l.seller_id).filter(Boolean))] as string[];
    const listingIds = withCounts.map((l) => l.id);
    // Filter of ends_at > now() is handled server-side in the RPC.
    const [membershipsRes, promosRes] = await Promise.all([
      sellerIds.length > 0
        ? supabase.rpc("get_sellers_show_in_browse", { p_user_ids: sellerIds })
        : Promise.resolve({ data: [] as Array<{ user_id: string; show_in_browse: boolean }> }),
      listingIds.length > 0
        ? supabase.rpc("get_public_listing_promotions", { p_listing_ids: listingIds })
        : Promise.resolve({ data: [] as unknown[] }),
    ]);

    const showInBrowseBySeller = new Map<string, boolean>();
    for (const m of (membershipsRes.data ?? []) as Array<{
      user_id: string;
      show_in_browse: boolean;
    }>) {
      showInBrowseBySeller.set(m.user_id, m.show_in_browse !== false);
    }
    withCounts = withCounts.filter(
      (l) => !l.seller_id || (showInBrowseBySeller.get(l.seller_id as string) ?? true),
    );

    const promoBoost = new Map<string, number>();
    // Track the soonest-expiring active promotion per listing so cards can
    // surface a "Promoted · ends in X" badge with a real expiry date.
    const promoByListing = new Map<
      string,
      { addon_slug: string; starts_at: string; ends_at: string; created_at: string }
    >();
    for (const p of (promosRes.data ?? []) as Array<{
      listing_id: string;
      addon_slug: string;
      starts_at: string;
      ends_at: string;
      created_at: string;
    }>) {
      const w = p.addon_slug.includes("home") ? 3 : p.addon_slug.includes("browse") ? 2 : 1;
      promoBoost.set(p.listing_id, Math.max(promoBoost.get(p.listing_id) ?? 0, w));
      const existing = promoByListing.get(p.listing_id);
      if (!existing || Date.parse(p.ends_at) < Date.parse(existing.ends_at)) {
        promoByListing.set(p.listing_id, {
          addon_slug: p.addon_slug,
          starts_at: p.starts_at,
          ends_at: p.ends_at,
          created_at: p.created_at,
        });
      }
    }
    type WithPromo = (typeof withCounts)[number] & {
      active_promotion: {
        addon_slug: string;
        starts_at: string;
        ends_at: string;
        created_at: string;
      } | null;
    };
    let withPromo: WithPromo[] = withCounts.map((l) => ({
      ...l,
      active_promotion: promoByListing.get(l.id) ?? null,
    }));
    if (data.promotedOnly === true) {
      withPromo = withPromo.filter((l) => l.active_promotion != null);
    }
    if (data.sort === "promotion_expiry_asc") {
      withPromo = [...withPromo].sort((a, b) => {
        const ea = a.active_promotion ? Date.parse(a.active_promotion.ends_at) : Infinity;
        const eb = b.active_promotion ? Date.parse(b.active_promotion.ends_at) : Infinity;
        return ea - eb;
      });
    } else if (data.sort === "promotion_expiry_desc") {
      withPromo = [...withPromo].sort((a, b) => {
        const ea = a.active_promotion ? Date.parse(a.active_promotion.ends_at) : -Infinity;
        const eb = b.active_promotion ? Date.parse(b.active_promotion.ends_at) : -Infinity;
        return eb - ea;
      });
    } else if (data.sort === "boosted_rank") {
      withPromo = [...withPromo].sort((a, b) => {
        const ra = promoBoost.get(a.id) ?? 0;
        const rb = promoBoost.get(b.id) ?? 0;
        if (rb !== ra) return rb - ra;
        const ea = a.active_promotion ? Date.parse(a.active_promotion.ends_at) : Infinity;
        const eb = b.active_promotion ? Date.parse(b.active_promotion.ends_at) : Infinity;
        if (ea !== eb) return ea - eb;
        return Date.parse(b.created_at) - Date.parse(a.created_at);
      });
    } else if (promoBoost.size > 0) {
      withPromo = [...withPromo].sort(
        (a, b) => (promoBoost.get(b.id) ?? 0) - (promoBoost.get(a.id) ?? 0),
      );
    }
    withCounts = withPromo as unknown as typeof withCounts;




    // Outcome post-filter for cases that depend on auction state.
    if (data.outcome === "ended_unsold") {
      withCounts = withCounts.filter((l) => {
        if (l.status === "sold") return false;
        const a = auctionMetaByListing.get(l.id);
        if (!a) return false;
        const endedTerminal = a.ended || ["ended_no_reserve", "ended_unpaid", "canceled"].includes(a.state ?? "");
        return endedTerminal && !a.reserve_met && l.status !== "rented";
      });
    } else if (data.outcome === "sold") {
      // Include auctions that ended with reserve met even if status not yet 'sold'.
      withCounts = withCounts.filter((l) => {
        if (l.status === "sold") return true;
        const a = auctionMetaByListing.get(l.id);
        return !!(a && a.ended && a.reserve_met);
      });
    } else if (data.outcome === "active") {
      // Exclude listings whose auction has terminally ended (unsold) even if
      // status was flipped back to 'active' by the relist job.
      withCounts = withCounts.filter((l) => {
        const a = auctionMetaByListing.get(l.id);
        if (!a) return true;
        return !(a.ended || ["ended_no_reserve", "ended_unpaid", "canceled", "ended_sold"].includes(a.state ?? ""));
      });
    }


    if (data.officialPremium === "only") {
      withCounts = withCounts.filter((l) => l.is_premium === true);
    } else if (data.officialPremium === "exclude") {
      withCounts = withCounts.filter((l) => l.is_premium !== true);
    }

    if (needsMetaPost) {
      const { computeQualityScore } = await import("@/lib/domain-score");
      const scoreOf = (l: (typeof withCounts)[number]) =>
        l.drops_score ?? computeQualityScore(l.domain, l.tld, { isDictionaryWord: !!l.is_dictionary_word });
      const regTs = (l: (typeof withCounts)[number]) =>
        l.registered_at ? Date.parse(l.registered_at) : null;
      if (data.sort === "score_desc") {
        withCounts.sort((a, b) => scoreOf(b) - scoreOf(a));
      } else if (data.sort === "age_desc") {
        // Oldest first (earliest registered_at). Unknowns sink to bottom.
        withCounts.sort((a, b) => {
          const ta = regTs(a), tb = regTs(b);
          if (ta == null && tb == null) return 0;
          if (ta == null) return 1;
          if (tb == null) return -1;
          return ta - tb;
        });
      } else if (data.sort === "age_asc") {
        // Newest first (most recently registered). Unknowns sink to bottom.
        withCounts.sort((a, b) => {
          const ta = regTs(a), tb = regTs(b);
          if (ta == null && tb == null) return 0;
          if (ta == null) return 1;
          if (tb == null) return -1;
          return tb - ta;
        });
      } else if (data.sort === "premium_first") {
        withCounts.sort((a, b) => {
          const pa = (a.is_premium ? 2 : 0) + (a.featured ? 1 : 0);
          const pb = (b.is_premium ? 2 : 0) + (b.featured ? 1 : 0);
          return pb - pa;
        });
      } else if (data.sort === "best_match") {
        // Blend of premium/featured status and quality score. Ties break
        // to the more recently created listing so new inventory surfaces.
        withCounts.sort((a, b) => {
          const pa = (a.is_premium ? 4 : 0) + (a.featured ? 2 : 0);
          const pb = (b.is_premium ? 4 : 0) + (b.featured ? 2 : 0);
          if (pa !== pb) return pb - pa;
          const sd = scoreOf(b) - scoreOf(a);
          if (sd !== 0) return sd;
          return Date.parse(b.created_at) - Date.parse(a.created_at);
        });
      }
      withCounts = withCounts.slice(0, data.limit);
    }

    return { listings: withCounts };
  });



export const suggestListings = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z
      .object({
        q: z.string().min(1).max(64),
        type: z.enum(["buy", "rent", "auction"]).optional(),
        availability: z.enum(["available", "all"]).default("available"),
        limit: z.number().min(1).max(10).default(8),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    let query = supabase
      .from("listings")
      .select("id, domain, tld, slug, listing_type, buy_price, monthly_price, currency, status");

    if (data.availability === "available") query = query.eq("status", "active");
    else query = query.in("status", ["active", "rented", "pending"]);
    if (data.type) query = query.eq("listing_type", data.type);

    query = query
      .ilike("domain", `%${data.q}%`)
      .order("featured", { ascending: false })
      .limit(data.limit);

    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return { suggestions: rows ?? [] };
  });

export const getPublicListing = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ slug: z.string() }).parse(data))
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: listing, error } = await supabase
      .from("listings")
      .select(
        "id, seller_id, domain, tld, slug, listing_type, buy_price, monthly_price, min_rental_months, reserve_price, currency, description, category, allow_offers, view_count, created_at",
      )
      .eq("slug", data.slug)
      .eq("status", "active")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!listing) return { listing: null, auction: null, bids: [], seller: null, whois: null, active_promotion: null, active_promotions: [] };

    const { data: auction } = await supabase
      .from("auctions")
      .select("id, starts_at, ends_at, starting_bid, current_bid, min_increment, bid_count, ended, state, winner_id, reserve_price, reserve_met")
      .eq("listing_id", listing.id)
      .maybeSingle();

    const { data: bids } = auction
      ? await supabase
          .from("bids")
          .select("id, amount, created_at, bidder_id")
          .eq("auction_id", auction.id)
          .order("created_at", { ascending: false })
          .limit(10)
      : { data: [] as never[] };

    const { data: seller } = await supabase
      .from("profiles")
      .select("id, display_name, avatar_url")
      .eq("id", listing.seller_id)
      .maybeSingle();

    // Best-effort on-demand RDAP fill so detail pages show the reg-age
    // even for brand-new listings not yet in the drops crawl.
    try {
      const { ensureRegisteredAt } = await import("@/lib/domain-age.server");
      await ensureRegisteredAt([listing.domain], { maxLookups: 1 });
    } catch (e) {
      console.warn("ensureRegisteredAt (detail) failed", (e as Error)?.message);
    }

    const { data: whois } = await supabase
      .from("dropped_domains")
      .select("registered_at, availability_checked_at, is_available")
      .eq("domain", listing.domain)
      .maybeSingle();

    const { data: countRows } = await supabase.rpc("get_favorites_counts", { p_listing_ids: [listing.id] });
    const favorites_count = Number(countRows?.[0]?.favorites_count ?? 0);

    // Active promotions for this listing (all currently active add-ons).
    const { data: promosRaw } = await supabase.rpc("get_public_listing_promotions", {
      p_listing_ids: [listing.id],
    });
    const promos = ((promosRaw ?? []) as Array<{ ends_at: string }>)
      .slice()
      .sort((a, b) => a.ends_at.localeCompare(b.ends_at));
    const active_promotions_raw = (promos ?? []) as Array<{
      id: string;
      addon_slug: string;
      starts_at: string;
      ends_at: string;
      created_at: string;
    }>;
    const addonSlugs = Array.from(new Set(active_promotions_raw.map((p) => p.addon_slug)));
    const addonNameMap = new Map<string, string>();
    if (addonSlugs.length) {
      const { data: addons } = await supabase
        .from("promotion_addons")
        .select("slug, name")
        .in("slug", addonSlugs);
      for (const a of (addons ?? []) as Array<{ slug: string; name: string }>) {
        addonNameMap.set(a.slug, a.name);
      }
    }
    const active_promotions = active_promotions_raw.map((p) => ({
      ...p,
      addon_name: addonNameMap.get(p.addon_slug) ?? p.addon_slug,
    }));
    const active_promotion = active_promotions[0] ?? null;

    return {
      listing: { ...listing, favorites_count },
      auction,
      bids: bids ?? [],
      seller,
      whois: whois ?? null,
      active_promotion,
      active_promotions,
    };
  });

// Live availability check for the Quick View modal. Combines the current
// marketplace listing status with a fresh RDAP lookup so buyers see the
// most up-to-date state right before they open checkout.
export const getListingLiveAvailability = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ id: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data }) => {
    const supabase = publicClient();
    const { data: listing, error } = await supabase
      .from("listings")
      .select("id, domain, status")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!listing) {
      return {
        listingStatus: "missing" as const,
        isRegistered: null as boolean | null,
        rdapStatus: null as string | null,
        checkedAt: new Date().toISOString(),
      };
    }

    // RDAP lookup is best-effort — never block the response on a slow registry.
    let isRegistered: boolean | null = null;
    let rdapStatus: string | null = null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6_000);
      try {
        const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(listing.domain)}`, {
          method: "GET",
          headers: {
            accept: "application/rdap+json",
            "user-agent": "DomainryBot/1.0 (+https://domainry.app; quick-view-live)",
          },
          signal: ctrl.signal,
          redirect: "follow",
        });
        rdapStatus = String(res.status);
        if (res.status === 200) isRegistered = true;
        else if (res.status === 404) isRegistered = false;
      } finally {
        clearTimeout(t);
      }
    } catch {
      // network/timeout — leave isRegistered as null (unknown)
    }

    return {
      listingStatus: listing.status as string,
      isRegistered,
      rdapStatus,
      checkedAt: new Date().toISOString(),
    };
  });

export const listLiveAuctions = createServerFn({ method: "GET" })
  .handler(async () => {
    const supabase = publicClient();
    const { data: auctions } = await supabase
      .from("auctions")
      .select(
        "id, listing_id, starts_at, ends_at, starting_bid, current_bid, bid_count, ended, listings!inner(id, domain, slug, tld, currency, status)",
      )
      .eq("ended", false)
      .eq("listings.status", "active")
      .order("ends_at", { ascending: true })
      .limit(12);
    return { auctions: auctions ?? [] };
  });

// ============ AUTHED: LISTINGS CRUD ============

export const listingInput = z.object({
  domain: z.string().min(3).max(100).regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i, "Enter a valid domain like example.com"),
  listing_type: z.enum(["buy", "rent", "auction"]),
  description: z.string().max(2000).optional(),
  category: z.string().max(50).optional(),
  buy_price: z.number().positive().max(10_000_000).nullable().optional(),
  monthly_price: z.number().positive().max(1_000_000).nullable().optional(),
  // Minimum rental commitment in months. Policy: rentals require at least 3.
  min_rental_months: z.number().int().min(3).max(60).optional(),
  reserve_price: z.number().positive().max(10_000_000).nullable().optional(),
  currency: z.string().length(3).default("USD"),
  allow_offers: z.boolean().default(true),
  auction_days: z.union([z.literal(3), z.literal(7), z.literal(14)]).optional(),
  starting_bid: z.number().positive().optional(),
  auction_starts_at: z
    .string()
    .datetime()
    .optional()
    .refine((v) => (v ? isValidAuctionStart(v) : true), {
      message: AUCTION_SCHEDULE_ERROR,
    }),
  auction_timezone: timezoneSchema.optional(),
  // Optional client-generated idempotency key (UUID). When present, retrying
  // the same submission (e.g. after a 429/504) returns the original row
  // instead of inserting a duplicate.
  idempotency_key: z.string().uuid().optional(),
}).refine(

  (v) => {
    // If a monthly_price is set, min_rental_months must be >= 3.
    if (v.monthly_price != null) return (v.min_rental_months ?? 3) >= 3;
    return true;
  },
  { message: "Rentals require a minimum of 3 months.", path: ["min_rental_months"] },
).superRefine((v, ctx) => {
  if (v.listing_type !== "auction") return;
  if (v.starting_bid == null || !(v.starting_bid > 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["starting_bid"],
      message: "Starting bid must be a positive number.",
    });
  }
  if (v.reserve_price != null) {
    if (!(v.reserve_price > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reserve_price"],
        message: "Reserve price must be a positive number.",
      });
    } else if (v.starting_bid != null && v.reserve_price < v.starting_bid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reserve_price"],
        message: "Reserve price cannot be lower than the starting bid.",
      });
    }
  }
});

function slugify(input: string) {
  return input.trim().toLowerCase().replace(/[^a-z0-9.]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function randomToken() {
  return "domainry-verify-" + Math.random().toString(36).slice(2, 12);
}

export const createListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => listingInput.parse(data))
  .handler(async ({ data, context }) => {
    await assertFeatureEnabled("listings_create_enabled");
    const { supabase, userId } = context;
    const clean = data.domain.trim().toLowerCase();
    const dot = clean.indexOf(".");
    const tld = dot >= 0 ? clean.slice(dot + 1) : "";
    const slugBase = slugify(clean);
    const slug = `${slugBase}-${Math.random().toString(36).slice(2, 6)}`;
    const token = randomToken();

    // Idempotency short-circuit: if the caller replays the same key (e.g. a
    // retry after a 429/504 that may or may not have hit the DB), return the
    // original row instead of inserting a duplicate. Runs before rate-limit
    // and spam scoring so retries don't burn quota.
    if (data.idempotency_key) {
      const { data: existing } = await supabase
        .from("listings")
        .select("*")
        .eq("seller_id", userId)
        .eq("idempotency_key", data.idempotency_key)
        .maybeSingle();
      if (existing) {
        // For auction listings, make sure the sibling auction row exists —
        // covers the case where the first attempt inserted the listing but
        // failed before the auction insert.
        if (data.listing_type === "auction") {
          const { data: auctionRow } = await supabase
            .from("auctions")
            .select("id")
            .eq("listing_id", existing.id)
            .maybeSingle();
          if (!auctionRow) {
            const starts = data.auction_starts_at ? new Date(data.auction_starts_at) : new Date();
            const days = data.auction_days ?? 7;
            const ends = new Date(starts.getTime() + days * 86400000).toISOString();
            await supabase.from("auctions").insert({
              listing_id: existing.id,
              starts_at: starts.toISOString(),
              ends_at: ends,
              starting_bid: data.starting_bid ?? data.reserve_price ?? 100,
              current_bid: null,
              min_increment: 25,
              timezone: data.auction_timezone ?? null,
            } as never);
          }
        }
        return { listing: existing };
      }
    }

    // Spam gate: rate limit + score the listing's user-supplied content (domain + description + category).
    const { scoreContent, flagContent, rateLimit, getClientIp } = await import("./security.server");
    const { getRequest } = await import("@tanstack/react-start/server");
    const ip = getClientIp(getRequest().headers);
    const within = await rateLimit(`${ip}|${userId}`, "listing_create", 10, 3600);
    if (!within) throw new Error("Too many new listings — please wait before creating another.");

    const snippet = [clean, data.description ?? "", data.category ?? ""].filter(Boolean).join(" \n ").trim();
    const { score, reasons } = await scoreContent(snippet);

    // Hard block obviously spammy listings.
    if (score >= 20) {
      await flagContent({ contentType: "listing", contentId: clean, userId, score, reasons, snippet });
      throw new Error("This listing was blocked as suspicious. Please rephrase and try again.");
    }

    const quarantine = score >= 10;

    const insertPayload = {
      seller_id: userId,
      domain: clean,
      tld,
      slug,
      listing_type: data.listing_type,
      status: "draft",
      verification: "unverified",
      verification_token: token,
      description: data.description ?? null,
      category: data.category ?? null,
      buy_price: data.buy_price ?? null,
      monthly_price: data.monthly_price ?? null,
      min_rental_months: data.monthly_price != null ? (data.min_rental_months ?? 3) : 3,
      reserve_price: data.reserve_price ?? null,
      currency: data.currency,
      allow_offers: data.allow_offers,
      pending_moderation: quarantine,
      moderation_score: score,
      idempotency_key: data.idempotency_key ?? null,
    };

    const { data: row, error } = await supabase
      .from("listings")
      .insert(insertPayload as never)
      .select()
      .single();
    if (error) {
      // Unique-violation on (seller_id, idempotency_key) means a concurrent
      // retry won the race — fetch and return that row instead of erroring.
      if (data.idempotency_key && (error.code === "23505" || /duplicate key|unique/i.test(error.message))) {
        const { data: existing } = await supabase
          .from("listings")
          .select("*")
          .eq("seller_id", userId)
          .eq("idempotency_key", data.idempotency_key)
          .maybeSingle();
        if (existing) return { listing: existing };
      }
      throw new Error(error.message);
    }

    if (score >= 5) {
      await flagContent({
        contentType: "listing",
        contentId: row.id,
        userId,
        score,
        reasons,
        snippet,
      });
    }


    if (data.listing_type === "auction") {
      const starts = data.auction_starts_at ? new Date(data.auction_starts_at) : new Date();
      const days = data.auction_days ?? 7;
      const ends = new Date(starts.getTime() + days * 86400000).toISOString();
      const { error: aerr } = await supabase.from("auctions").insert({
        listing_id: row.id,
        starts_at: starts.toISOString(),
        ends_at: ends,
        starting_bid: data.starting_bid ?? data.reserve_price ?? 100,
        current_bid: null,
        min_increment: 25,
        timezone: data.auction_timezone ?? null,
      } as never);
      if (aerr) throw new Error(aerr.message);
    }

    return { listing: row };
  });

export const publishListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // RLS: sellers can read their own listings, admins can read any.
    const { data: listing, error: readErr } = await supabase
      .from("listings")
      .select("id, verification, seller_id, pending_moderation")
      .eq("id", data.id)
      .single();
    if (readErr) throw new Error(readErr.message);
    if (listing.seller_id !== userId) throw new Error("Forbidden");
    if (listing.verification !== "verified") {
      throw new Error("Verify domain ownership before publishing.");
    }
    if (listing.pending_moderation) {
      throw new Error("This listing is under moderation review and can't be published yet.");
    }
    const { error } = await supabase.from("listings").update({ status: "active" }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });


export const deleteListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("listings").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listMyListings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // RLS scopes reads to the seller (`auth.uid() = seller_id`) — no admin key needed.
    const { supabase } = context;
    const { data, error } = await supabase
      .from("listings")
      .select("*")
      .eq("seller_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    const ids = rows.map((r) => r.id);
    const counts = new Map<string, number>();
    const auctions = new Map<
      string,
      { starts_at: string; ends_at: string; starting_bid: number; timezone: string | null }
    >();
    if (ids.length > 0) {
      const { data: countRows } = await supabase.rpc("get_favorites_counts", { p_listing_ids: ids });
      for (const c of countRows ?? []) counts.set(c.listing_id, Number(c.favorites_count));
      const { data: auctionRows } = await supabase
        .from("auctions")
        .select("listing_id, starts_at, ends_at, starting_bid, timezone")
        .in("listing_id", ids);
      for (const a of (auctionRows ?? []) as Array<{
        listing_id: string;
        starts_at: string;
        ends_at: string;
        starting_bid: number;
        timezone: string | null;
      }>) {
        auctions.set(a.listing_id, {
          starts_at: a.starts_at,
          ends_at: a.ends_at,
          starting_bid: Number(a.starting_bid),
          timezone: a.timezone ?? null,
        });
      }
    }
    return {
      listings: rows.map((r) => ({
        ...r,
        favorites_count: counts.get(r.id) ?? 0,
        auction: auctions.get(r.id) ?? null,
      })),
    };
  });

// Per-listing activity roll-up: offers by status, latest order status, and
// active rental status. One RPC-shaped call so the dashboard renders in a
// single round-trip.
export const listMyListingActivity = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // All reads here are scoped to the current user; RLS on offers/orders/rentals/messages
    // permits self-reads, so the user client is sufficient (no service_role required).
    const { supabase } = context;
    const userId = context.userId;

    const [listingsRes, offersRes, ordersRes, rentalsRes, messagesRes] = await Promise.all([
      supabase.from("listings").select("id").eq("seller_id", userId),
      supabase
        .from("offers")
        .select("id, listing_id, status, amount, updated_at, listings!inner(seller_id)")
        .eq("listings.seller_id", userId),
      supabase
        .from("orders")
        .select("id, listing_id, status, amount, currency, updated_at")
        .eq("seller_id", userId)
        .order("updated_at", { ascending: false }),
      supabase
        .from("rentals")
        .select("id, listing_id, status, monthly_amount, currency, current_period_end, updated_at")
        .eq("seller_id", userId)
        .order("updated_at", { ascending: false }),
      supabase
        .from("messages")
        .select("id, listing_id, read_at")
        .eq("recipient_id", userId)
        .is("read_at", null),
    ]);

    if (listingsRes.error) throw new Error(listingsRes.error.message);
    if (offersRes.error) throw new Error(offersRes.error.message);
    if (ordersRes.error) throw new Error(ordersRes.error.message);
    if (rentalsRes.error) throw new Error(rentalsRes.error.message);
    if (messagesRes.error) throw new Error(messagesRes.error.message);

    type Activity = {
      offers_pending: number;
      offers_countered: number;
      offers_accepted: number;
      latest_order: { status: string; amount: number; currency: string; updated_at: string } | null;
      active_rental: { status: string; monthly_amount: number; currency: string; current_period_end: string | null } | null;
      unread_messages: number;
    };
    const byListing = new Map<string, Activity>();
    for (const l of listingsRes.data ?? []) {
      byListing.set(l.id, {
        offers_pending: 0,
        offers_countered: 0,
        offers_accepted: 0,
        latest_order: null,
        active_rental: null,
        unread_messages: 0,
      });
    }
    for (const o of offersRes.data ?? []) {
      const a = byListing.get(o.listing_id);
      if (!a) continue;
      if (o.status === "pending") a.offers_pending += 1;
      else if (o.status === "countered") a.offers_countered += 1;
      else if (o.status === "accepted") a.offers_accepted += 1;
    }
    for (const ord of ordersRes.data ?? []) {
      const a = byListing.get(ord.listing_id);
      if (!a || a.latest_order) continue; // rows are pre-sorted desc, keep the newest
      a.latest_order = {
        status: ord.status,
        amount: Number(ord.amount),
        currency: ord.currency,
        updated_at: ord.updated_at,
      };
    }
    for (const r of rentalsRes.data ?? []) {
      const a = byListing.get(r.listing_id);
      if (!a || a.active_rental) continue;
      a.active_rental = {
        status: r.status,
        monthly_amount: Number(r.monthly_amount),
        currency: r.currency,
        current_period_end: r.current_period_end,
      };
    }
    for (const m of messagesRes.data ?? []) {
      const a = byListing.get(m.listing_id);
      if (!a) continue;
      a.unread_messages += 1;
    }

    return { activity: Object.fromEntries(byListing) as Record<string, Activity> };
  });



export const getMyListing = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("listings")
      .select("*")
      .eq("id", data.id)
      .eq("seller_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { listing: row };
  });

export const updateListingPricing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({
      id: z.string().uuid(),
      buy_price: z.number().positive().max(10_000_000).nullable().optional(),
      monthly_price: z.number().positive().max(1_000_000).nullable().optional(),
      min_rental_months: z.number().int().min(3).max(60).optional(),
    })
      .refine(
        (v) => v.monthly_price == null || (v.min_rental_months ?? 3) >= 3,
        { message: "Rentals require a minimum of 3 months.", path: ["min_rental_months"] },
      )
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const patch: {
      buy_price?: number | null;
      monthly_price?: number | null;
      min_rental_months?: number;
    } = {};
    if (data.buy_price !== undefined) patch.buy_price = data.buy_price;
    if (data.monthly_price !== undefined) {
      patch.monthly_price = data.monthly_price;
      patch.min_rental_months = data.monthly_price != null ? (data.min_rental_months ?? 3) : 3;
    } else if (data.min_rental_months !== undefined) {
      patch.min_rental_months = data.min_rental_months;
    }
    const { data: row, error } = await supabase
      .from("listings")
      .update(patch)
      .eq("id", data.id)
      .eq("seller_id", userId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { listing: row };
  });


// ============ DNS VERIFY ============

export const verifyDomainOwnership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: listing, error } = await supabaseAdmin
      .from("listings")
      .select("id, domain, verification_token, seller_id")
      .eq("id", data.id)
      .single();
    if (error) throw new Error(error.message);
    if (listing.seller_id !== userId) throw new Error("Forbidden");
    if (!listing.verification_token) throw new Error("No verification token");

    // Query Google DNS-over-HTTPS for TXT records on the domain
    const res = await fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(listing.domain)}&type=TXT`,
      { headers: { accept: "application/dns-json" } },
    );
    if (!res.ok) throw new Error("DNS lookup failed");
    const json = (await res.json()) as { Answer?: Array<{ data: string }> };
    const records = (json.Answer ?? []).map((a) => a.data.replace(/^"|"$/g, ""));
    const matched = records.some((r) => r.includes(listing.verification_token!));

    const newStatus = matched ? "verified" : "failed";
    await supabase.from("listings").update({ verification: newStatus }).eq("id", listing.id);
    return { verified: matched, records };
  });

// ============ BIDS ============

export const placeBid = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({
      auction_id: z.string().uuid(),
      amount: z.number().positive().max(10_000_000),
      // Optional client-supplied idempotency key. When the same key is sent
      // twice (retry after network blip, double-click, offline queue flush,
      // etc.) the RPC returns the original outcome without re-inserting
      // bids, updating the auction, or firing duplicate notifications.
      idempotency_key: z.string().uuid().optional(),
    }).parse(data),
  )
  .handler(async ({ data, context }) => {
    await assertFeatureEnabled("bidding_enabled");
    const { supabase } = context;
    // Per-attempt bid correlation ID — every log line, audit row, and the
    // returned payload carry this so a specific bid attempt can be traced
    // from the browser toast through server logs into integration tests.
    const bidCid = (globalThis.crypto?.randomUUID?.() ?? `bid_${Date.now().toString(36)}`);
    const { getCurrentCorrelationId } = await import("@/lib/correlation-context.server");
    const requestCid = getCurrentCorrelationId() ?? null;
    console.info("[placeBid] attempt", {
      bid_cid: bidCid,
      request_cid: requestCid,
      auction_id: data.auction_id,
      actor_id: context.userId,
      amount: data.amount,
      has_idempotency_key: Boolean(data.idempotency_key),
    });
    // Delegate to the SECURITY DEFINER RPC which enforces all bid rules
    // (auction state, ownership, min-increment, proxy bidding, anti-snipe,
    // notifications, idempotency) and performs the bid insert with the
    // correct identity. The direct `insert into bids` path violates RLS —
    // the RPC is the supported entry point.
    const { data: result, error } = await supabase.rpc("place_bid", {
      p_auction_id: data.auction_id,
      p_amount: data.amount,
      p_max_amount: undefined,
      p_idempotency_key: data.idempotency_key,
    });
    if (error) {
      const { toFriendlyBidError } = await import("@/lib/bid-errors");
      const { classifyBidFailure, formatBidClassification } = await import("@/lib/bid-classifier");
      const friendly = toFriendlyBidError(error);
      const classification = classifyBidFailure(error);
      // Structured single-line record — parseable by the CI harness AND
      // by ops running grep against production logs.
      console.error("[placeBid] rpc failed", {
        bid_cid: bidCid,
        request_cid: requestCid,
        source: "marketplace.placeBid",
        code: (error as { code?: string }).code,
        status: (error as { status?: number }).status ?? null,
        kind: friendly.kind,
        decision: classification.decision,
        rule: classification.rule,
        rule_detail: classification.detail,
        raw: error.message,
      });
      // Emit the shared classification marker on its own line so the
      // existing `[classify decision=...]` grep in scripts/ci/* picks it up.
      console.error(`[placeBid] ${formatBidClassification(classification)} bid_cid=${bidCid} request_cid=${requestCid ?? "-"} source=marketplace.placeBid`);
      if (friendly.kind === "policy") {
        const { recordBidRlsAlert } = await import("@/lib/bid-alerts.server");
        await recordBidRlsAlert({
          source: "marketplace.placeBid",
          auctionId: data.auction_id,
          actorId: context.userId,
          rawCode: (error as { code?: string }).code ?? null,
          rawMessage: error.message,
          bidCid,
          requestCid,
        });
      }
      const { recordBidFailure } = await import("@/lib/bid-failure-log.server");
      await recordBidFailure({
        source: "marketplace.placeBid",
        auctionId: data.auction_id,
        actorId: context.userId,
        bidCid,
        requestCid,
        classification,
        code: (error as { code?: string }).code ?? null,
        status: (error as { status?: number }).status ?? null,
        rawMessage: error.message,
      });
      const err = new Error(friendly.message) as Error & { bid_cid?: string; classification?: typeof classification };
      err.bid_cid = bidCid;
      err.classification = classification;
      throw err;
    }
    // `idempotent_replay: true` is stamped by the RPC when the outcome came
    // from a stored prior attempt rather than fresh work.
    const replay = Boolean(
      result && typeof result === "object" && (result as Record<string, unknown>).idempotent_replay,
    );
    console.info("[placeBid] ok", {
      bid_cid: bidCid,
      request_cid: requestCid,
      idempotent_replay: replay,
    });
    return { ok: true, new_bid: data.amount, result, idempotent_replay: replay, bid_cid: bidCid };
  });


export const listMyBids = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("bids")
      .select("id, amount, created_at, auction_id, auctions(id, listing_id, current_bid, ends_at, ended, listings(domain, slug))")
      .eq("bidder_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { bids: data ?? [] };
  });

// ============ OFFERS ============

export const makeOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        listing_id: z.string().uuid(),
        amount: z.number().positive().max(10_000_000),
        message: z.string().max(500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await assertFeatureEnabled("offers_enabled");
    const { supabase, userId } = context;
    const { data: listing, error } = await supabase
      .from("listings")
      .select("id, seller_id, allow_offers, status")
      .eq("id", data.listing_id)
      .single();
    if (error) throw new Error(error.message);
    if (listing.seller_id === userId) throw new Error("You cannot offer on your own listing.");
    if (!listing.allow_offers) throw new Error("Seller is not accepting offers.");
    if (listing.status !== "active") throw new Error("Listing is not active.");

    // Spam scoring + rate limit on the message body.
    const { scoreContent, flagContent, rateLimit, getClientIp } = await import("./security.server");
    const { getRequest } = await import("@tanstack/react-start/server");
    const ip = getClientIp(getRequest().headers);
    const within = await rateLimit(`${ip}|${userId}`, "offer_create", 20, 3600);
    if (!within) throw new Error("Too many offers — please wait a few minutes and try again.");

    const snippet = (data.message ?? "").trim();
    const { score, reasons } = snippet ? await scoreContent(snippet) : { score: 0, reasons: [] as string[] };
    if (score >= 15) {
      // Hard-block obvious spam and log it for admins.
      await flagContent({ contentType: "offer", contentId: data.listing_id, userId, score, reasons, snippet });
      throw new Error("Your message was blocked as suspicious. Please rephrase and try again.");
    }

    const { data: inserted, error: ierr } = await supabase
      .from("offers")
      .insert({
        listing_id: data.listing_id,
        buyer_id: userId,
        amount: data.amount,
        message: data.message ?? null,
      })
      .select("id")
      .single();
    if (ierr) throw new Error(ierr.message);

    if (score >= 8 && inserted?.id) {
      // Soft flag — offer goes through but appears in moderation queue.
      await flagContent({ contentType: "offer", contentId: inserted.id, userId, score, reasons, snippet });
    }
    return { ok: true };
  });


export const respondToOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["accept", "decline", "counter"]),
        counter_amount: z.number().positive().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    // Verify the caller is the seller of the listing this offer is on.
    // Defense in depth — the RLS policy also enforces this, but we fail fast
    // with a clear error and prevent buyers from ever reaching the update path.
    const { data: offerRow, error: lookupErr } = await context.supabase
      .from("offers")
      .select("id, listings!inner(seller_id)")
      .eq("id", data.id)
      .maybeSingle();
    if (lookupErr) throw new Error(lookupErr.message);
    if (!offerRow) throw new Error("Offer not found");
    const sellerId = (offerRow as unknown as { listings: { seller_id: string } }).listings.seller_id;
    if (sellerId !== context.userId) throw new Error("Only the seller can respond to this offer");

    const update: { status: "accepted" | "declined" | "countered"; counter_amount?: number } = {
      status: data.action === "accept" ? "accepted" : data.action === "decline" ? "declined" : "countered",
    };
    if (data.action === "counter") {
      if (!data.counter_amount) throw new Error("Counter amount required");
      update.counter_amount = data.counter_amount;
    }
    const { error } = await context.supabase.from("offers").update(update).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listMyOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const [made, received] = await Promise.all([
      context.supabase
        .from("offers")
        .select("*, listings(domain, slug)")
        .eq("buyer_id", context.userId)
        .order("created_at", { ascending: false }),
      context.supabase
        .from("offers")
        .select("*, listings!inner(domain, slug, seller_id)")
        .eq("listings.seller_id", context.userId)
        .order("created_at", { ascending: false }),
    ]);
    return { made: made.data ?? [], received: received.data ?? [] };
  });

// ============ MESSAGES ============

export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        listing_id: z.string().uuid(),
        recipient_id: z.string().uuid(),
        body: z.string().min(1).max(2000),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    await assertFeatureEnabled("messaging_enabled");
    const { supabase, userId } = context;
    if (data.recipient_id === userId) throw new Error("You cannot message yourself.");

    // Spam gate: rate limit, dedup, and content scoring.
    const { scoreContent, flagContent, rateLimit, getClientIp } = await import("./security.server");
    const { getRequest } = await import("@tanstack/react-start/server");
    const ip = getClientIp(getRequest().headers);

    // 30 messages per 10 minutes per user+ip.
    const within = await rateLimit(`${ip}|${userId}`, "message_send", 30, 600);
    if (!within) throw new Error("You're sending messages too quickly — please wait a few minutes.");

    // 8 messages per 10 minutes to any single recipient (anti-harassment).
    const perRecip = await rateLimit(`${userId}|${data.recipient_id}`, "message_to_recipient", 8, 600);
    if (!perRecip) throw new Error("Too many messages to this user in a short window. Please wait before sending more.");

    const body = data.body.trim();
    const { score, reasons } = await scoreContent(body);

    // Duplicate/repeat detection: identical body to same recipient in last 10 minutes.
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: dupes } = await supabase
      .from("messages")
      .select("id")
      .eq("sender_id", userId)
      .eq("recipient_id", data.recipient_id)
      .eq("body", body)
      .gte("created_at", since)
      .limit(1);
    const isRepeat = (dupes?.length ?? 0) > 0;
    const finalScore = score + (isRepeat ? 10 : 0);
    const finalReasons = isRepeat ? [...reasons, "repeat_message"] : reasons;

    // Hard-block obvious spam.
    if (finalScore >= 20) {
      await flagContent({
        contentType: "message",
        contentId: data.listing_id,
        userId,
        score: finalScore,
        reasons: finalReasons,
        snippet: body,
      });
      throw new Error("Your message was blocked as suspicious. Please rephrase and try again.");
    }

    // Score >= 10 => quarantine (hidden from recipient, visible to sender + admins).
    const quarantine = finalScore >= 10;

    const { data: inserted, error } = await supabase
      .from("messages")
      .insert({
        listing_id: data.listing_id,
        sender_id: userId,
        recipient_id: data.recipient_id,
        body,
        hidden_by_moderation: quarantine,
        spam_score: finalScore,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    if (finalScore >= 5 && inserted?.id) {
      await flagContent({
        contentType: "message",
        contentId: inserted.id,
        userId,
        score: finalScore,
        reasons: finalReasons,
        snippet: body,
      });
    }

    return { ok: true, quarantined: quarantine };
  });

export const listMyThreads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("messages")
      .select("*, listings(domain, slug)")
      .or(`sender_id.eq.${context.userId},recipient_id.eq.${context.userId}`)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return { messages: data ?? [] };
  });

export const getThread = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ listing_id: z.string().uuid(), other_user_id: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: rows, error } = await supabase
      .from("messages")
      .select("id, body, sender_id, recipient_id, created_at, read_at")
      .eq("listing_id", data.listing_id)
      .or(
        `and(sender_id.eq.${userId},recipient_id.eq.${data.other_user_id}),and(sender_id.eq.${data.other_user_id},recipient_id.eq.${userId})`,
      )
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return { messages: rows ?? [] };
  });

// ============ FAVORITES ============

export const toggleFavorite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ listing_id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: existing } = await context.supabase
      .from("favorites")
      .select("user_id")
      .eq("user_id", context.userId)
      .eq("listing_id", data.listing_id)
      .maybeSingle();
    if (existing) {
      await context.supabase.from("favorites").delete().eq("user_id", context.userId).eq("listing_id", data.listing_id);
      return { favorited: false };
    }
    await context.supabase.from("favorites").insert({ user_id: context.userId, listing_id: data.listing_id });
    return { favorited: true };
  });

// ============ WATCH ALERTS ============

export const listMyWatchAlerts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ onlyUnread: z.boolean().default(false), limit: z.number().min(1).max(200).default(100) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("watch_alerts")
      .select("id, listing_id, kind, old_value, new_value, read_at, created_at, listings(id, domain, slug, listing_type, currency)")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.onlyUnread) q = q.is("read_at", null);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const { count } = await context.supabase
      .from("watch_alerts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .is("read_at", null);
    return { alerts: rows ?? [], unread_count: count ?? 0 };
  });

export const getUnreadWatchAlertCount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { count, error } = await context.supabase
      .from("watch_alerts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .is("read_at", null);
    if (error) throw new Error(error.message);
    return { unread_count: count ?? 0 };
  });

export const markWatchAlertsRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).optional(), all: z.boolean().default(false) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase.from("watch_alerts").update({ read_at: new Date().toISOString() }).eq("user_id", context.userId).is("read_at", null);
    if (!data.all) {
      if (!data.ids || data.ids.length === 0) return { updated: 0 };
      q = q.in("id", data.ids);
    }
    const { error, data: updated } = await q.select("id");
    if (error) throw new Error(error.message);
    return { updated: updated?.length ?? 0 };
  });

export const removeFavorites = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ listing_ids: z.array(z.string().uuid()).min(1).max(500) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("favorites")
      .delete()
      .eq("user_id", context.userId)
      .in("listing_id", data.listing_ids);
    if (error) throw new Error(error.message);
    return { removed: data.listing_ids.length };
  });

export const listMyFavorites = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("favorites")
      .select("listing_id, created_at, notify_availability, notify_price, listings(*)")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { favorites: data ?? [] };
  });

export const updateFavoriteNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        listing_id: z.string().uuid(),
        notify_availability: z.boolean().optional(),
        notify_price: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const patch: { notify_availability?: boolean; notify_price?: boolean } = {};
    if (data.notify_availability !== undefined) patch.notify_availability = data.notify_availability;
    if (data.notify_price !== undefined) patch.notify_price = data.notify_price;
    if (Object.keys(patch).length === 0) return { ok: true };
    const { error } = await context.supabase
      .from("favorites")
      .update(patch)
      .eq("user_id", context.userId)
      .eq("listing_id", data.listing_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });


// ============ PROFILE ============

export const getMyProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("profiles")
      .select("*")
      .eq("id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { profile: data };
  });

export const updateMyProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        display_name: z.string().min(1).max(80).optional(),
        bio: z.string().max(500).optional(),
        avatar_url: z.string().url().max(500).optional().nullable(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("profiles")
      .update(data)
      .eq("id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============ DOMAIN WATCHES ============

const priceThreshold = z
  .union([z.number().positive().max(100_000_000), z.null()])
  .optional();

export const listMyWatches = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("domain_watches")
      .select(
        "id, listing_id, notify_available, max_buy_price, max_monthly_price, active, last_alerted_at, created_at, listings(id, domain, slug, tld, listing_type, buy_price, monthly_price, currency, status)",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return { watches: data ?? [] };
  });

export const createWatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        listing_id: z.string().uuid(),
        notify_available: z.boolean().default(true),
        max_buy_price: priceThreshold,
        max_monthly_price: priceThreshold,
      })
      .refine(
        (v) =>
          v.notify_available === true ||
          (v.max_buy_price ?? null) !== null ||
          (v.max_monthly_price ?? null) !== null,
        { message: "Set at least one alert condition." },
      )
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("domain_watches")
      .upsert(
        {
          user_id: context.userId,
          listing_id: data.listing_id,
          notify_available: data.notify_available,
          max_buy_price: data.max_buy_price ?? null,
          max_monthly_price: data.max_monthly_price ?? null,
          active: true,
        },
        { onConflict: "user_id,listing_id" },
      )
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: row.id };
  });

export const updateWatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        notify_available: z.boolean().optional(),
        max_buy_price: priceThreshold,
        max_monthly_price: priceThreshold,
        active: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const patch: {
      notify_available?: boolean;
      max_buy_price?: number | null;
      max_monthly_price?: number | null;
      active?: boolean;
    } = {};
    if (data.notify_available !== undefined) patch.notify_available = data.notify_available;
    if (data.max_buy_price !== undefined) patch.max_buy_price = data.max_buy_price ?? null;
    if (data.max_monthly_price !== undefined) patch.max_monthly_price = data.max_monthly_price ?? null;
    if (data.active !== undefined) patch.active = data.active;
    if (Object.keys(patch).length === 0) return { ok: true };

    const { error } = await context.supabase
      .from("domain_watches")
      .update(patch)
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteWatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("domain_watches")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

