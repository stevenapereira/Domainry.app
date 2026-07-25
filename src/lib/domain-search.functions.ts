import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { buildRegisterUrl, readAffiliates, type Registrar } from "./dropped-domains.functions";

// Popular TLDs to suggest when the user types a bare SLD (no dot).
const DEFAULT_TLDS = ["com", "net", "io", "co", "app", "xyz", "ai", "dev"];

// Very small local sanitizer — allow ASCII letters/digits/hyphens/dots only.
const rawSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, "Enter a domain or keyword")
    .max(64, "Too long")
    .regex(/^[a-zA-Z0-9.-]+$/, "Only letters, numbers, dots and hyphens are allowed"),
});

function publicClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY!,
    { auth: { storage: undefined, persistSession: false, autoRefreshToken: false } },
  );
}

function normalizeInput(q: string): { sld: string; explicit: string | null } {
  const lower = q.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim();
  if (lower.includes(".")) {
    const parts = lower.split(".").filter(Boolean);
    if (parts.length >= 2) {
      return { sld: parts[0]!, explicit: parts.join(".") };
    }
  }
  return { sld: lower, explicit: null };
}

export type SearchCandidateStatus =
  | "available"
  | "taken"
  | "unknown";

export type SearchCandidate = {
  domain: string;
  tld: string;
  status: SearchCandidateStatus;
  registeredAt: string | null;
  registerUrl: string;
  rdapStatus: string;
  error: string | null;
};

export type MarketplaceMatch = {
  id: string;
  domain: string;
  slug: string;
  listing_type: string;
  buy_price: number | null;
  monthly_price: number | null;
  currency: string | null;
  status: string;
};

async function limitedAll<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export const searchDomains = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => rawSchema.parse(data ?? {}))
  .handler(async ({ data }) => {
    const { sld, explicit } = normalizeInput(data.q);
    if (!sld || sld.length < 1 || sld.length > 63) {
      return { query: data.q, candidates: [], listings: [] as MarketplaceMatch[] };
    }

    // Build candidate list: explicit domain first (deduped), then defaults.
    const seen = new Set<string>();
    const domains: string[] = [];
    const push = (d: string) => {
      const k = d.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        domains.push(k);
      }
    };
    if (explicit) push(explicit);
    for (const tld of DEFAULT_TLDS) push(`${sld}.${tld}`);

    // Run marketplace lookup + RDAP + registrar/affiliate resolve concurrently.
    const supabase = publicClient();
    const [listingsRes, affiliates, { readDefaultRegistrar, rdapLookup }] = await Promise.all([
      supabase
        .from("listings")
        .select("id, domain, slug, listing_type, buy_price, monthly_price, currency, status")
        .eq("status", "active")
        .ilike("domain", `%${sld}%`)
        .order("featured", { ascending: false })
        .limit(6),
      readAffiliates(),
      import("./dropped-domains.server"),
    ]);

    const registrar = (await readDefaultRegistrar()) as Registrar;

    const lookups = await limitedAll(domains, 5, async (domain) => {
      try {
        const r = await rdapLookup(domain);
        const status: SearchCandidateStatus =
          r.registered === false ? "available" : r.registered === true ? "taken" : "unknown";
        const tld = domain.split(".").slice(1).join(".");
        return {
          domain,
          tld,
          status,
          registeredAt: r.registeredAt,
          registerUrl: buildRegisterUrl(domain, registrar, affiliates),
          rdapStatus: r.status,
          error: r.error,
        } satisfies SearchCandidate;
      } catch (e) {
        const tld = domain.split(".").slice(1).join(".");
        return {
          domain,
          tld,
          status: "unknown" as const,
          registeredAt: null,
          registerUrl: buildRegisterUrl(domain, registrar, affiliates),
          rdapStatus: "error",
          error: e instanceof Error ? e.message : String(e),
        };
      }
    });

    // Sort: available first, then unknown, then taken. Preserve default TLD order otherwise.
    const rank: Record<SearchCandidateStatus, number> = { available: 0, unknown: 1, taken: 2 };
    lookups.sort((a, b) => rank[a.status] - rank[b.status]);

    return {
      query: data.q,
      registrar,
      candidates: lookups,
      listings: (listingsRes.data ?? []) as MarketplaceMatch[],
    };
  });
