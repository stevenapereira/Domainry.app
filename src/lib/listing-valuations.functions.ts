// Public Humbleworth valuations for marketplace listings (and any domain
// visible to the public site). Mirrors what /drops does, but writes rows
// to domain_valuation_history with dropped_domain_id = null so the same
// public reader powers cards, quick-view, detail pages, and dashboards.
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { fetchHumbleworthValuationsCached } from "@/lib/dropped-domains.functions";

export type ListingValuationRow = {
  domain: string;
  auction: number | null;
  marketplace: number | null;
  brokerage: number | null;
  source: string;
  recorded_at: string;
};

function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    key,
    {
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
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
    },
  );
}

const domainListSchema = z.object({
  domains: z
    .array(z.string().min(3).max(253).toLowerCase())
    .min(1)
    .max(50)
    .transform((arr) => Array.from(new Set(arr.map((d) => d.toLowerCase())))),
});

// Public reader — returns the most recent history row per requested domain.
export const getListingValuations = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => domainListSchema.parse(data))
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { data: rows, error } = await sb
      .from("domain_valuation_history")
      .select("domain, valuation_auction, valuation_marketplace, valuation_brokerage, source, recorded_at")
      .in("domain", data.domains)
      .order("recorded_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    const latest = new Map<string, ListingValuationRow>();
    for (const r of rows ?? []) {
      if (latest.has(r.domain)) continue;
      latest.set(r.domain, {
        domain: r.domain,
        auction: r.valuation_auction,
        marketplace: r.valuation_marketplace,
        brokerage: r.valuation_brokerage,
        source: r.source,
        recorded_at: r.recorded_at,
      });
    }
    return { valuations: Array.from(latest.values()) };
  });

// Public "Get valuation" for marketplace domains. Rate-limited globally.
export const requestListingValuations = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => domainListSchema.parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: allowed } = await supabaseAdmin.rpc("check_rate_limit", {
      p_identifier: "global",
      p_action: "public_get_listing_valuation",
      p_max_count: 30,
      p_window_seconds: 3600,
    });
    if (allowed === false) {
      throw new Error("Valuation service is warming up — please try again in a few minutes.");
    }

    const fetched = await fetchHumbleworthValuationsCached(data.domains);
    const now = new Date().toISOString();
    const rows: ListingValuationRow[] = [];

    if (fetched.valuations) {
      for (const v of fetched.valuations) {
        const domain = v.domain.toLowerCase();
        const auction = v.auction != null ? Math.round(v.auction) : null;
        const marketplace = v.marketplace != null ? Math.round(v.marketplace) : null;
        const brokerage = v.brokerage != null ? Math.round(v.brokerage) : null;

        const { error: insErr } = await supabaseAdmin.from("domain_valuation_history").insert({
          dropped_domain_id: null,
          domain,
          valuation_auction: auction,
          valuation_marketplace: marketplace,
          valuation_brokerage: brokerage,
          source: "humbleworth",
          recorded_at: now,
        });
        if (insErr) {
          console.error("listing valuation insert failed", domain, insErr.message);
          continue;
        }
        rows.push({
          domain,
          auction,
          marketplace,
          brokerage,
          source: "humbleworth",
          recorded_at: now,
        });
      }
    }

    return {
      valuations: rows,
      updated: rows.length,
      error: fetched.error,
      outage: fetched.outage,
    };
  });
