// Resolve an arbitrary 404 pathname into concrete deep links:
// - exact listing (by slug or bare domain)
// - exact dropped-domain (by domain)
// - fuzzy matches from both, ranked by prefix affinity
//
// Public: safe for anon since it only reads active listings + drops
// via narrow columns.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  pathname: z.string().max(512),
});

export type NotFoundMatchResult = {
  slugToken: string | null;         // cleaned last-segment token used for matching
  candidateDomain: string | null;   // best-guess ".com" candidate
  exactListing: { slug: string; domain: string; status: string } | null;
  exactDrop: { domain: string } | null;
  similarListings: { slug: string; domain: string; status: string }[];
  similarDrops: { domain: string }[];
};

const TLD_RE = /\.(com|net|org|io|app|co|ai|dev|xyz|shop|store|site|online|tech|me|us|uk|info|biz)$/i;

function tokenize(pathname: string): { token: string; hasTld: boolean } | null {
  const seg = pathname.replace(/^\/+|\/+$/g, "").split("/").pop() ?? "";
  const raw = decodeURIComponent(seg).toLowerCase();
  const cleaned = raw.replace(/[^a-z0-9.-]/g, "");
  if (cleaned.length < 2 || cleaned.length > 63) return null;
  return { token: cleaned, hasTld: TLD_RE.test(cleaned) };
}

export const resolveNotFoundMatches = createServerFn({ method: "GET" })
  .inputValidator((i: unknown) => Input.parse(i))
  .handler(async ({ data }): Promise<NotFoundMatchResult> => {
    const parsed = tokenize(data.pathname);
    if (!parsed) {
      return {
        slugToken: null, candidateDomain: null,
        exactListing: null, exactDrop: null,
        similarListings: [], similarDrops: [],
      };
    }
    const { token, hasTld } = parsed;
    const bare = hasTld ? token.replace(TLD_RE, "") : token;
    const candidateDomain = hasTld ? token : `${bare}.com`;

    const { createClient } = await import("@supabase/supabase-js");
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const supabase = createClient(process.env.SUPABASE_URL!, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
          h.set("apikey", key);
          return fetch(input, { ...init, headers: h });
        },
      },
    });

    // Exact + fuzzy listings. Use `or` to match by slug, domain, or the
    // guessed candidate domain. Publicly readable set only.
    const like = `%${bare}%`;
    const listingsRes = await supabase
      .from("listings")
      .select("slug,domain,status")
      .in("status", ["active", "pending"])
      .or(`slug.eq.${token},domain.eq.${candidateDomain},slug.ilike.${like},domain.ilike.${like}`)
      .limit(20);

    const dropsRes = await supabase
      .from("dropped_domains")
      .select("domain")
      .or(`domain.eq.${candidateDomain},domain.ilike.${like}`)
      .limit(20);

    const listings = (listingsRes.data ?? []) as { slug: string; domain: string; status: string }[];
    const drops = (dropsRes.data ?? []) as { domain: string }[];

    const exactListing =
      listings.find((l) => l.slug === token || l.domain === candidateDomain) ?? null;
    const exactDrop = drops.find((d) => d.domain === candidateDomain) ?? null;

    // Rank by prefix affinity, then length.
    const rank = <T extends { domain: string }>(rows: T[]) =>
      rows
        .filter((r) => r !== (exactListing as unknown) && r !== (exactDrop as unknown))
        .sort((a, b) => {
          const ap = a.domain.startsWith(bare) ? 0 : 1;
          const bp = b.domain.startsWith(bare) ? 0 : 1;
          if (ap !== bp) return ap - bp;
          return a.domain.length - b.domain.length;
        });

    const similarListings = rank(listings)
      .filter((l) => l !== exactListing)
      .slice(0, 5);
    const similarDrops = rank(drops)
      .filter((d) => d !== exactDrop)
      .slice(0, 5);

    return {
      slugToken: token,
      candidateDomain,
      exactListing,
      exactDrop,
      similarListings,
      similarDrops,
    };
  });
