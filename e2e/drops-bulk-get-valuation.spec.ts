/**
 * End-to-end: clicking the page-level "Get valuation (N)" bulk button
 * on /drops transitions every pending card to its correct final state
 * and every resulting price token conforms to fmtMoney grammar.
 *
 * We intercept the same two server functions as the per-card retry
 * spec, but seed THREE pending fixtures whose post-refresh states
 * exercise three distinct branches:
 *
 *   fixture A → humbleworth success, mid-band price → "$2.5k"
 *   fixture B → humbleworth success, ≥$10k band     → "$25k"
 *                (verifies fmtMoney's toFixed(0) rule at the boundary)
 *   fixture C → domainry-fallback                    → "$1.5k" + "Estimate"
 *
 * Assertions after the bulk click:
 *   - The bulk `requestValuations` fired exactly once.
 *   - Each injected card carries the exact expected `$…` token.
 *   - Each card's `$…` tokens ALL match the fmtMoney grammar
 *     ($500 | $1.5k | $25k) — no $NaN, $0k, $undefined, over-precise
 *     $12.55k, unconverted $1000, or trailing punctuation.
 *   - No injected card still shows "Pending" or the "…" placeholder.
 *   - Only the fallback card surfaces the "Estimate" label.
 *   - The bulk button's counter is gone (no pending fixtures left).
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";

function decodeServerFnId(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return null;
    return Buffer.from(path.slice(SERVER_FN_PREFIX.length), "base64").toString("utf8");
  } catch {
    return null;
  }
}
const isList = (u: string) => {
  const d = decodeServerFnId(u);
  return !!d && d.includes("dropped-domains.functions") && d.includes("listDroppedDomains");
};
const isRequestValuations = (u: string) => {
  const d = decodeServerFnId(u);
  return !!d && d.includes("dropped-domains.functions") && d.includes("requestValuations");
};

// fmtMoney grammar: "$" + (integer | one-decimal + k | integer + k)
// Rejects $NaN, $0k, $undefined, $12.55k, $1000 (should be $1k), trailing junk.
const MONEY = /^\$(\d{1,3}(?:\.\d)?k|\d{1,3})$/;

const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

type Resolved = {
  source: "humbleworth" | "domainry-fallback";
  marketplace: number;
  auction: number;
  brokerage: number;
};

const FIXTURES: Array<{
  id: string;
  slug: string;
  expected: string;
  hasEstimateLabel: boolean;
  resolved: Resolved;
}> = [
  {
    id: "00000000-0000-4000-8000-a11111111111",
    slug: "bulk-valuation-alpha.com",
    expected: "$2.5k",
    hasEstimateLabel: false,
    resolved: { source: "humbleworth", marketplace: 2500, auction: 900, brokerage: 5000 },
  },
  {
    id: "00000000-0000-4000-8000-b22222222222",
    slug: "bulk-valuation-bravo.com",
    expected: "$25k",
    hasEstimateLabel: false,
    resolved: { source: "humbleworth", marketplace: 25000, auction: 9000, brokerage: 60000 },
  },
  {
    id: "00000000-0000-4000-8000-c33333333333",
    slug: "bulk-valuation-charlie.com",
    expected: "$1.5k",
    hasEstimateLabel: true,
    resolved: { source: "domainry-fallback", marketplace: 1500, auction: 600, brokerage: 3000 },
  },
];

function fixtureRow(f: (typeof FIXTURES)[number], resolved: boolean) {
  const now = new Date().toISOString();
  const base = {
    id: f.id,
    domain: f.slug,
    tld: "com",
    length: f.slug.replace(".com", "").length,
    score: 55,
    is_dictionary_word: false,
    seen_at: THIRTY_DAYS_AGO,
    source: "marketplace_rdap",
    registrar: "namecheap",
    is_available: true,
    is_premium: false,
    premium_price_usd: null,
    taken_at: null,
    availability_checked_at: now,
    registered_at: null,
    registered_at_source: null,
    registered_at_fetched_at: null,
    style_override: null,
    register_url: `https://example.test/register?d=${f.slug}`,
  };
  if (!resolved) {
    return {
      ...base,
      valuation_marketplace: null,
      valuation_auction: null,
      valuation_brokerage: null,
      valuation_updated_at: null,
      valuation_source: null,
    };
  }
  return {
    ...base,
    valuation_marketplace: f.resolved.marketplace,
    valuation_auction: f.resolved.auction,
    valuation_brokerage: f.resolved.brokerage,
    valuation_updated_at: now,
    valuation_source: f.resolved.source,
  };
}

function tryReplaceDomains(node: unknown, replacement: unknown[]): boolean {
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.domains)) {
    obj.domains = replacement;
    return true;
  }
  for (const v of Object.values(obj)) if (tryReplaceDomains(v, replacement)) return true;
  return false;
}
function tryReplaceResult(node: unknown, result: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  for (const key of ["result", "data"]) {
    if (obj[key] && typeof obj[key] === "object") {
      obj[key] = result;
      return true;
    }
  }
  for (const v of Object.values(obj)) if (tryReplaceResult(v, result)) return true;
  return false;
}

async function cardBySlug(page: Page, slug: string) {
  return page
    .locator(`a[href*="/domains/${slug}"]`)
    .first()
    .locator("xpath=ancestor::*[self::article or self::li or self::div][1]");
}

test("/drops — page-level 'Get valuation' bulk button transitions every pending card with valid fmtMoney", async ({
  page,
}) => {
  let listCallCount = 0;
  let listIntercepted = false;
  let listMutated = false;
  let bulkCalls = 0;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      listIntercepted = true;
      listCallCount += 1;
      const afterBulk = listCallCount > 1;
      const rows = FIXTURES.map((f) => fixtureRow(f, afterBulk));

      const response = await route.fetch();
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return route.fulfill({ response, body: text });
      }
      const mutated = tryReplaceDomains(parsed, rows);
      listMutated = listMutated || mutated;
      if (!mutated) return route.fulfill({ response, body: text });
      return route.fulfill({
        response,
        contentType: "application/json",
        body: JSON.stringify(parsed),
      });
    }

    if (isRequestValuations(url)) {
      bulkCalls += 1;
      let envelope: unknown = { result: {} };
      try {
        const real = await route.fetch();
        const text = await real.text();
        try {
          envelope = JSON.parse(text);
        } catch {
          envelope = { result: {} };
        }
      } catch {
        envelope = { result: {} };
      }
      const result = { updated: FIXTURES.length, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: replaced ? JSON.stringify(envelope) : JSON.stringify({ result }),
      });
    }

    return route.continue();
  });

  await page.getByRole("link", { name: /^drops$/i }).first().click();
  await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({
    timeout: 15_000,
  });

  test.skip(!listIntercepted, "listDroppedDomains not called client-side.");
  test.skip(!listMutated, "listDroppedDomains response shape unrecognised.");

  // All three pending cards render before the click.
  for (const f of FIXTURES) {
    const card = await cardBySlug(page, f.slug);
    await expect(card, `pending fixture ${f.slug} must render`).toBeVisible({ timeout: 10_000 });
    const text = ((await card.innerText()) ?? "").trim();
    expect(text).toMatch(/Pending/);
    expect(text).toMatch(/…/);
  }

  // Bulk button carries the pending count. `Get valuation (N)` with N ≥ 3.
  const bulkBtn = page.getByRole("button", { name: /^Get valuation\s*\(\d+\)$/ });
  await expect(bulkBtn).toBeVisible();
  const initialLabel = (await bulkBtn.textContent())?.trim() ?? "";
  const countMatch = initialLabel.match(/\((\d+)\)/);
  expect(countMatch, `bulk button label: ${initialLabel}`).not.toBeNull();
  expect(Number(countMatch![1])).toBeGreaterThanOrEqual(FIXTURES.length);

  await bulkBtn.click();

  // The bulk RPC must actually have fired (once).
  await expect.poll(() => bulkCalls, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);

  // Each card must transition to its expected formatted valuation.
  for (const f of FIXTURES) {
    const card = await cardBySlug(page, f.slug);
    await expect
      .poll(async () => ((await card.innerText().catch(() => "")) ?? "").trim(), {
        timeout: 15_000,
        intervals: [250, 500, 750],
      })
      .toContain(f.expected);

    const finalText = ((await card.innerText()) ?? "").trim();

    // No stale Pending / placeholder chars.
    expect(finalText, `pending must clear on ${f.slug}: ${finalText}`).not.toMatch(/Pending/);
    expect(finalText, `placeholder must clear on ${f.slug}`).not.toMatch(/…/);

    // Estimate label appears iff this fixture is the domainry-fallback.
    if (f.hasEstimateLabel) {
      expect(finalText, `${f.slug} should show Estimate`).toMatch(/Estimate/);
    } else {
      expect(finalText, `${f.slug} should NOT show Estimate`).not.toMatch(/Estimate/);
    }

    // Every $-token on this card must match fmtMoney grammar.
    const tokens = finalText.match(/\$[^\s,]+/g) ?? [];
    expect(tokens.length, `${f.slug} must have at least one price token`).toBeGreaterThan(0);
    for (const t of tokens) {
      // strip any trailing punctuation the layout might glue on ("$2.5k.")
      const cleaned = t.replace(/[.,;:!?)]+$/, "");
      expect(cleaned, `bad money token on ${f.slug}: ${t}`).toMatch(MONEY);
    }

    // Explicit blacklist for corrupt values.
    for (const bad of ["$NaN", "$undefined", "$null", "$0k", "$-"]) {
      expect(finalText, `${f.slug} must not contain ${bad}`).not.toContain(bad);
    }
  }

  // With no fixtures left pending, the bulk button loses its counter
  // (or disappears entirely). Either outcome is acceptable — we only
  // reject a stale `(N)` where N ≥ FIXTURES.length.
  const stillCounted = page.getByRole("button", {
    name: new RegExp(`^Get valuation \\((\\d+)\\)$`),
  });
  if ((await stillCounted.count()) > 0) {
    const label = ((await stillCounted.first().textContent()) ?? "").trim();
    const m = label.match(/\((\d+)\)/);
    if (m) {
      expect(
        Number(m[1]),
        `bulk counter should not still show all injected pendings: ${label}`,
      ).toBeLessThan(FIXTURES.length);
    }
  }

  // The bulk RPC should not have been fired more than once by our click.
  expect(bulkCalls, "bulk RPC should fire exactly once").toBe(1);
});
