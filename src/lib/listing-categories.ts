// High-level "discovery" categories for the marketplace filter row.
// Kept intentionally coarse so users can narrow the vault at a glance —
// distinct from the fine-grained semantic classifier used for card icons.

export type ListingCategoryKey =
  | "business"
  | "brandable"
  | "keyword"
  | "short"
  | "numeric"
  | "tech";

export const LISTING_CATEGORIES: { key: ListingCategoryKey; label: string }[] = [
  { key: "business", label: "Business" },
  { key: "brandable", label: "Brandable" },
  { key: "keyword", label: "Keyword" },
  { key: "short", label: "Short" },
  { key: "numeric", label: "Numeric" },
  { key: "tech", label: "Tech" },
];

const BUSINESS_TOKENS = [
  "business", "biz", "corp", "company", "consult", "agency", "group",
  "enterprise", "partners", "capital", "invest", "advisor", "advisory",
  "holdings", "ventures", "trade", "market",
];

const TECH_TOKENS = [
  "tech", "ai", "app", "cloud", "data", "dev", "code", "cyber", "crypto",
  "chain", "web", "digital", "soft", "byte", "byt", "byte", "quantum",
  "compute", "server", "net", "api", "sdk", "labs", "lab", "io",
];

// Rough dictionary-word / "keyword domain" detector: a purely alphabetic SLD
// that contains a common English suffix or a well-known keyword token.
const KEYWORD_TOKENS = [
  ...BUSINESS_TOKENS,
  ...TECH_TOKENS,
  "shop", "store", "market", "buy", "sell", "hire", "learn", "study",
  "travel", "hotel", "food", "coffee", "wine", "beer", "music", "game",
  "play", "sport", "fitness", "health", "care", "life", "love", "home",
  "house", "auto", "car", "bike", "fly", "media", "news", "art", "photo",
  "design", "studio",
];

function sldOf(domain: string): string {
  return (domain.split(".")[0] ?? "").toLowerCase();
}

function containsAny(sld: string, tokens: string[]): boolean {
  return tokens.some((t) => sld.includes(t));
}

export function matchesCategory(
  domain: string,
  tld: string | null | undefined,
  category: ListingCategoryKey,
): boolean {
  const sld = sldOf(domain);
  if (!sld) return false;
  switch (category) {
    case "short":
      return sld.length <= 5;
    case "numeric":
      return /\d/.test(sld);
    case "business":
      return containsAny(sld, BUSINESS_TOKENS);
    case "tech": {
      const t = (tld ?? "").toLowerCase();
      if (t === "ai" || t === "io" || t === "dev" || t === "app") return true;
      return containsAny(sld, TECH_TOKENS);
    }
    case "keyword":
      return /^[a-z]+$/.test(sld) && containsAny(sld, KEYWORD_TOKENS);
    case "brandable":
      // Letters-only, 5–10 chars, not a plain keyword domain.
      return (
        /^[a-z]+$/.test(sld) &&
        sld.length >= 5 &&
        sld.length <= 10 &&
        !containsAny(sld, KEYWORD_TOKENS)
      );
    default:
      return false;
  }
}

export function matchesAnyCategory(
  domain: string,
  tld: string | null | undefined,
  categories: ListingCategoryKey[] | null | undefined,
): boolean {
  if (!categories || categories.length === 0) return true;
  return categories.some((c) => matchesCategory(domain, tld, c));
}
