/**
 * End-to-end: /drops price sort (valuation asc/desc) orders by the
 * underlying NUMERIC price, not the formatted display string.
 *
 * Why this matters: fmtMoney renders "$200", "$500", "$1.5k", "$9k",
 * "$25k". A naive string sort would order them as
 *   "$1.5k" < "$200" < "$25k" < "$500" < "$9k"
 * which is nowhere near the numeric order 200 < 500 < 1500 < 9000 < 25000.
 * We intercept `listDroppedDomains`, splice in fixtures whose numeric
 * order deliberately disagrees with their alphabetic order, then
 * toggle the "Valuation · low → high" / "Valuation · high → low"
 * sort and assert the rendered card sequence matches the numeric
 * ordering — proving the comparator sorts on the number, not the
 * formatted label.
 *
 * NEW-drop promotion is bypassed by dating every fixture's
 * `seen_at` to 30 days ago (well past the 24h ribbon window) and
 * using slugs that do not exist in the "recently new" tracker.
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

// Fixtures — the `bestVal` per drop is max(marketplace, auction,
// brokerage). Values chosen so numeric order ≠ alphabetic-of-formatted
// order:
//
//   slug                        bestVal   formatted
//   e2e-price-alpha.com            200    "$200"
//   e2e-price-bravo.com            500    "$500"
//   e2e-price-charlie.com        1_500    "$1.5k"
//   e2e-price-delta.com          9_000    "$9k"
//   e2e-price-echo.com          25_000    "$25k"
const FIXTURES = [
  { slug: "e2e-price-alpha.com", bestVal: 200 },
  { slug: "e2e-price-bravo.com", bestVal: 500 },
  { slug: "e2e-price-charlie.com", bestVal: 1500 },
  { slug: "e2e-price-delta.com", bestVal: 9000 },
  { slug: "e2e-price-echo.com", bestVal: 25000 },
] as const;

// Deterministic expectations.
const EXPECTED_ASC = [...FIXTURES]
  .sort((a, b) => a.bestVal - b.bestVal)
  .map((f) => f.slug);
const EXPECTED_DESC = [...EXPECTED_ASC].reverse();

// The naive string-sort of formatted labels — used ONLY to prove the
// two orderings differ, so a false-passing sort couldn't accidentally
// satisfy both.
function fmtMoneyLike(n: number): string {
  return n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${n}`;
}
const NAIVE_STRING_ASC = [...FIXTURES]
  .sort((a, b) => fmtMoneyLike(a.bestVal).localeCompare(fmtMoneyLike(b.bestVal)))
  .map((f) => f.slug);

const THIRTY_DAYS_AGO_ISO = new Date(
  Date.now() - 30 * 24 * 60 * 60 * 1000,
).toISOString();

function fixtureRow(slug: string, bestVal: number) {
  return {
    id: `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`,
    domain: slug,
    tld: "com",
    length: slug.replace(".com", "").length,
    score: 50,
    is_dictionary_word: false,
    // Old enough that NEW-drop promotion cannot re-order our fixtures.
    seen_at: THIRTY_DAYS_AGO_ISO,
    source: "marketplace_rdap",
    registrar: "namecheap",
    // Spread `bestVal` across the three buckets so the comparator's
    // Math.max(...) picks it up. We place it on `marketplace` and
    // leave the other two lower to prove the max wins.
    valuation_marketplace: bestVal,
    valuation_auction: Math.floor(bestVal / 4),
    valuation_brokerage: Math.floor(bestVal / 2),
    valuation_updated_at: new Date().toISOString(),
    valuation_source: "humbleworth",
    is_available: true,
    is_premium: false,
    premium_price_usd: null,
    taken_at: null,
    availability_checked_at: new Date().toISOString(),
    registered_at: null,
    registered_at_source: null,
    registered_at_fetched_at: null,
    style_override: null,
    register_url: `https://example.test/register?d=${slug}`,
  };
}

function tryReplaceDomains(node: unknown, replacement: unknown[]): boolean {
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

async function readRenderedFixtureOrder(page: Page): Promise<string[]> {
  // Read every fixture's slug in the order it appears in the DOM by
  // scanning the anchor links the grid renders per card.
  const slugSet = new Set(FIXTURES.map((f) => f.slug));
  const hrefs = await page
    .locator('a[href*="/domains/"]')
    .evaluateAll((els) =>
      (els as HTMLAnchorElement[])
        .map((a) => a.getAttribute("href") ?? "")
        .filter(Boolean),
    );
  const seen = new Set<string>();
  const order: string[] = [];
  for (const href of hrefs) {
    const m = href.match(/\/domains\/([^/?#]+)/);
    if (!m) continue;
    const slug = m[1];
    if (!slugSet.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    order.push(slug);
  }
  return order;
}

async function selectSort(page: Page, label: RegExp) {
  const trigger = page.getByRole("combobox", { name: /Sort drops/i });
  await trigger.click();
  await page.getByRole("option", { name: label }).click();
  // Radix closes the listbox; give React a tick to re-sort/render.
  await page.waitForTimeout(400);
}

test.describe("/drops price sort uses numeric values, not formatted strings", () => {
  test("valuation asc/desc orders match numeric bestVal ordering", async ({
    page,
  }) => {
    // Sanity: our chosen fixtures actually exercise the bug — the
    // numeric ordering must differ from the naive alphabetic-of-formatted
    // ordering, otherwise the test can't prove anything.
    expect(
      EXPECTED_ASC.join(",") !== NAIVE_STRING_ASC.join(","),
      "Test fixtures are broken: numeric ASC order equals string ASC order — pick different values.",
    ).toBeTruthy();

    let intercepted = false;
    let mutated = false;

    await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

    await page.route("**/_serverFn/**", async (route: Route) => {
      if (
        route.request().method() !== "POST" ||
        !isListDroppedDomains(route.request().url())
      ) {
        return route.continue();
      }
      intercepted = true;
      const response = await route.fetch();
      const bodyText = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        return route.fulfill({ response, body: bodyText });
      }
      mutated = tryReplaceDomains(
        parsed,
        FIXTURES.map((f) => fixtureRow(f.slug, f.bestVal)),
      );
      if (!mutated) return route.fulfill({ response, body: bodyText });
      return route.fulfill({
        response,
        contentType: "application/json",
        body: JSON.stringify(parsed),
      });
    });

    await page.getByRole("link", { name: /^drops$/i }).first().click();
    await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });

    test.skip(
      !intercepted,
      "listDroppedDomains was not called client-side — cannot verify sort.",
    );
    test.skip(
      !mutated,
      "listDroppedDomains response shape unrecognised — no `domains` array to splice.",
    );

    // Confirm every fixture rendered before we start toggling sort.
    for (const f of FIXTURES) {
      await expect(
        page.locator(`a[href*="/domains/${f.slug}"]`).first(),
        `fixture ${f.slug} did not render`,
      ).toBeVisible({ timeout: 10_000 });
    }

    // ASC: low → high, numeric.
    await selectSort(page, /Valuation · low\s*(?:→|->)\s*high/i);
    const ascOrder = await readRenderedFixtureOrder(page);
    expect(
      ascOrder,
      `ASC order must match numeric bestVal ordering. Got:  ${ascOrder.join(", ")}\nExpected: ${EXPECTED_ASC.join(", ")}`,
    ).toEqual(EXPECTED_ASC);
    // Also prove it's not the string-sort fallback.
    expect(
      ascOrder,
      `ASC order accidentally matches the naive string-sort of formatted labels (${NAIVE_STRING_ASC.join(", ")}) — comparator is sorting on the formatted string, not the number.`,
    ).not.toEqual(NAIVE_STRING_ASC);

    // DESC: high → low, numeric — exact reverse of ASC.
    await selectSort(page, /Valuation · high\s*(?:→|->)\s*low/i);
    const descOrder = await readRenderedFixtureOrder(page);
    expect(
      descOrder,
      `DESC order must match reverse numeric bestVal ordering. Got:  ${descOrder.join(", ")}\nExpected: ${EXPECTED_DESC.join(", ")}`,
    ).toEqual(EXPECTED_DESC);
  });
});
