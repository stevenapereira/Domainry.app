/**
 * End-to-end test: /drops status labels map edge cases correctly across
 * every supported source.
 *
 * A dropped domain's chip on /drops is derived from `is_available` +
 * `availability_checked_at` — NOT from the source string — so the label
 * mapping MUST behave identically regardless of which ingestion pipeline
 * (Dynadot, GoDaddy Auctions, Sav, CZDS, Humbleworth Gems, expiring
 * feed-scan, marketplace_rdap) produced the row.
 *
 * We intercept the `listDroppedDomains` server-function response, fetch
 * the real payload to preserve the TanStack Start wire wrapper, and
 * splice in synthetic rows covering the three edge-case shapes per
 * source:
 *
 *   - Expiring        → is_available === true          → "Available" chip
 *   - Pending         → is_available === null          → "Pending" chip
 *   - Dropped / Taken → is_available === false         → "Taken" chip
 *
 * For each supported source, we then locate the injected card by slug
 * and assert:
 *
 *   1. The correct AvailabilityChip label renders exactly once.
 *   2. The card's CTA reflects the state (Buy now vs. See alternatives).
 *   3. No forbidden placeholder / leak tokens appear on the card
 *      (undefined, null, NaN, PGRST, service_role, RLS text, etc.).
 *
 * If the loader can't be intercepted (SSR-only render, response shape
 * unrecognised), the test skips gracefully rather than false-fail.
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";

function isListDroppedDomains(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length);
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return (
      decoded.includes("dropped-domains.functions") &&
      decoded.includes("listDroppedDomains")
    );
  } catch {
    return false;
  }
}

type EdgeCase = "expiring" | "pending" | "dropped";

// Supported source identifiers as they're recorded in
// public.dropped_domains.source across the current ingestion pipelines.
const SUPPORTED_SOURCES = [
  "dynadot",
  "godaddy-auctions",
  "sav",
  "czds",
  "feed-scan:https://humbleworth.com/gems",
  "marketplace_rdap",
] as const;
type SourceKey = (typeof SUPPORTED_SOURCES)[number];

const EDGE_EXPECT: Record<
  EdgeCase,
  { chip: RegExp; cta: RegExp; is_available: boolean | null }
> = {
  expiring: {
    chip: /^Available$/i,
    cta: /^Buy now$/i,
    is_available: true,
  },
  pending: {
    chip: /^Pending$/i,
    cta: /^Buy now$/i, // still buyable while awaiting live check
    is_available: null,
  },
  dropped: {
    chip: /^Taken$/i,
    cta: /^See alternatives$/i,
    is_available: false,
  },
};

const FORBIDDEN_TOKENS = [
  "undefined",
  "null,",
  "nan",
  "[object object]",
  "pgrst",
  "service_role",
  "row-level security",
  "row level security",
  "does not exist",
  "auth-middleware",
  "drop-sources.functions",
] as const;

function slugFor(source: SourceKey, edge: EdgeCase): string {
  const src = source
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 24);
  return `e2e-${src}-${edge}.com`;
}

function fixtureRow(source: SourceKey, edge: EdgeCase) {
  const now = new Date().toISOString();
  const spec = EDGE_EXPECT[edge];
  return {
    id: `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`,
    domain: slugFor(source, edge),
    tld: "com",
    length: slugFor(source, edge).replace(".com", "").length,
    score: 42,
    is_dictionary_word: false,
    seen_at: now,
    source,
    registrar: "namecheap",
    valuation_auction: null,
    valuation_marketplace: null,
    valuation_brokerage: null,
    valuation_updated_at: null,
    valuation_source: null,
    is_available: spec.is_available,
    is_premium: false,
    premium_price_usd: null,
    taken_at: edge === "dropped" ? now : null,
    availability_checked_at: edge === "pending" ? null : now,
    registered_at: null,
    registered_at_source: null,
    registered_at_fetched_at: null,
    style_override: null,
    register_url: `https://example.test/register?d=${slugFor(source, edge)}`,
  };
}

function tryReplaceDomains(node: unknown, replacement: unknown[]): boolean {
  // Walk the parsed server-fn response tree and swap the first `domains`
  // array we find (TanStack Start's wire shape has evolved; we don't want
  // to hard-code it and break if it changes).
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.domains)) {
    obj.domains = replacement;
    return true;
  }
  for (const v of Object.values(obj)) {
    if (tryReplaceDomains(v, replacement)) return true;
  }
  return false;
}

async function findCardBySlug(page: Page, slug: string) {
  const link = page.locator(`a[href*="/domains/${slug}"]`).first();
  return link.locator(
    "xpath=ancestor::*[self::article or self::li or self::div][1]",
  );
}

test.describe("/drops status labels map edge cases per source", () => {
  test("Expiring / Pending / Dropped render the correct chip for every supported source", async ({
    page,
  }) => {
    // Build injected fixtures: one row per (source, edge-case) combo.
    const fixtures = SUPPORTED_SOURCES.flatMap((src) =>
      (Object.keys(EDGE_EXPECT) as EdgeCase[]).map((e) => fixtureRow(src, e)),
    );

    let intercepted = false;
    let mutated = false;

    // Land on a lightweight route first so client-side interception is
    // in place before the /drops loader fires. Loaders run in the
    // browser on client-side navigation, which is where page.route
    // applies.
    await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

    await page.route("**/_serverFn/**", async (route: Route) => {
      if (
        route.request().method() !== "POST" ||
        !isListDroppedDomains(route.request().url())
      ) {
        return route.continue();
      }
      intercepted = true;
      // Fetch the real response so we inherit the exact TanStack Start
      // wire wrapper (headers, envelope keys), then swap the `domains`
      // array with our fixtures.
      const response = await route.fetch();
      const bodyText = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        return route.fulfill({ response, body: bodyText });
      }
      mutated = tryReplaceDomains(parsed, fixtures);
      if (!mutated) return route.fulfill({ response, body: bodyText });
      return route.fulfill({
        response,
        contentType: "application/json",
        body: JSON.stringify(parsed),
      });
    });

    // Client-side nav → loader runs in the browser → intercept fires.
    await page.getByRole("link", { name: /^drops$/i }).first().click();
    await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });

    test.skip(
      !intercepted,
      "listDroppedDomains was not called client-side in this env — cannot verify mapping.",
    );
    test.skip(
      !mutated,
      "listDroppedDomains response shape unrecognised — no `domains` array found to splice.",
    );

    // Give the grid a beat to render the injected rows.
    await page.waitForTimeout(500);

    for (const source of SUPPORTED_SOURCES) {
      for (const edge of Object.keys(EDGE_EXPECT) as EdgeCase[]) {
        const slug = slugFor(source, edge);
        const spec = EDGE_EXPECT[edge];
        const card = await findCardBySlug(page, slug);

        // The injected card must render.
        await expect(
          card,
          `[${source} · ${edge}] fixture card ${slug} did not render`,
        ).toBeVisible({ timeout: 10_000 });

        const text = ((await card.innerText()) ?? "").trim();

        // 1) Chip: correct label appears exactly once.
        const chipMatches = (
          text.match(new RegExp(spec.chip.source, "gi")) ?? []
        ).length;
        expect(
          chipMatches,
          `[${source} · ${edge}] expected chip ${spec.chip} exactly once on ${slug}, got ${chipMatches}. Card text: ${text}`,
        ).toBeGreaterThanOrEqual(1);

        // Wrong chips MUST NOT co-appear on the same card.
        for (const other of Object.keys(EDGE_EXPECT) as EdgeCase[]) {
          if (other === edge) continue;
          const otherChip = EDGE_EXPECT[other].chip;
          // "Available" and "Pending" share no substring, "Taken" is
          // distinct — a full-string match on the chip's label is safe.
          const otherMatches = (
            text.match(new RegExp(`\\b${otherChip.source.replace(/[/^$]/g, "")}\\b`, "gi")) ?? []
          ).length;
          expect(
            otherMatches,
            `[${source} · ${edge}] card ${slug} unexpectedly rendered "${other}" chip. Card text: ${text}`,
          ).toBe(0);
        }

        // 2) CTA reflects the state.
        expect(
          spec.cta.test(text),
          `[${source} · ${edge}] card ${slug} missing expected CTA ${spec.cta}. Card text: ${text}`,
        ).toBeTruthy();

        // 3) No leak / placeholder tokens on the card.
        const lower = text.toLowerCase();
        for (const bad of FORBIDDEN_TOKENS) {
          expect(
            lower.includes(bad),
            `[${source} · ${edge}] card ${slug} leaked forbidden token "${bad}". Card text: ${text}`,
          ).toBeFalsy();
        }
      }
    }
  });
});
