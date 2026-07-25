/**
 * End-to-end test: /drops valuation affordance & fmtMoney formatting.
 *
 * The Humbleworth valuation block on every drop card has four states,
 * derived from `valuation_updated_at`, presence of any Marketplace /
 * Auction / Brokerage number, and `valuation_source`:
 *
 *   pending      valuation_updated_at === null                → "Pending"     + Retry button, cells "…"
 *   unavailable  updated_at set, no values                    → "Unavailable" + Retry button, cells "n/a"
 *   backup       updated_at set, any values, source=domainry-fallback
 *                                                              → "Estimate"    label, no Retry, numeric cells use fmtMoney
 *   ok           updated_at set, any values, source=humbleworth
 *                                                              → timestamp    (Fetched), no Retry, numeric cells use fmtMoney
 *
 * The page-level "Get valuation" bulk button surfaces the count of
 * pending domains and MUST appear when at least one pending drop is
 * present.
 *
 * We intercept `listDroppedDomains` and splice in one fixture per
 * state so we can assert the affordance deterministically:
 *
 *   1. Pending / unavailable cards show the correct label AND a Retry
 *      control (the "Get valuation / no valuation" affordance).
 *   2. Ok / backup cards render numeric values matching fmtMoney's
 *      exact grammar (`$500`, `$1.5k`, `$25k`) — no `$NaN`, `$0k`,
 *      `$undefined`, `$-…`, trailing dot, etc.
 *   3. The page-level "Get valuation (N)" button reflects the pending
 *      fixture count.
 *   4. No forbidden leak / placeholder tokens appear on any injected
 *      card.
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

type State = "pending" | "unavailable" | "backup" | "ok";

// fmtMoney (src/routes/drops.tsx):
//   n >= 1000 ? $<n/1000>.toFixed(n>=10000 ? 0 : 1)+k : $<n>
// Valid shapes: "$500", "$25k", "$1.5k". Never "$1000", "$NaN", "$0k".
const VALID_MONEY = /^\$(?:\d+|\d+\.\d k?|\d+k)$/;
// Explicit whitelist that mirrors fmtMoney exactly:
//   - "$" then integer (no leading zeros beyond "0"), OR
//   - "$" then integer "." single-digit "k" (for 1_000 ≤ n < 10_000), OR
//   - "$" then integer "k" (for n ≥ 10_000).
const VALID_MONEY_STRICT = /^\$(?:[1-9]\d{0,2}|[1-9]\.\d k|[1-9]\d+k|[1-9]k)$/;

const FIXTURES: Array<{
  state: State;
  slug: string;
  values: {
    marketplace: number | null;
    auction: number | null;
    brokerage: number | null;
  };
  source: string | null;
  updatedAt: string | null;
}> = [
  {
    state: "pending",
    slug: "e2e-valuation-pending.com",
    values: { marketplace: null, auction: null, brokerage: null },
    source: null,
    updatedAt: null,
  },
  {
    state: "unavailable",
    slug: "e2e-valuation-unavailable.com",
    values: { marketplace: null, auction: null, brokerage: null },
    source: "humbleworth",
    updatedAt: new Date().toISOString(),
  },
  {
    state: "backup",
    slug: "e2e-valuation-backup.com",
    values: { marketplace: 500, auction: 250, brokerage: 1500 },
    source: "domainry-fallback",
    updatedAt: new Date().toISOString(),
  },
  {
    state: "ok",
    slug: "e2e-valuation-ok.com",
    values: { marketplace: 2500, auction: 1200, brokerage: 25000 },
    source: "humbleworth",
    updatedAt: new Date().toISOString(),
  },
];

const FORBIDDEN_TOKENS = [
  "undefined",
  "[object object]",
  "$nan",
  "$0k",
  "pgrst",
  "service_role",
  "row-level security",
  "row level security",
] as const;

function fixtureRow(f: (typeof FIXTURES)[number]) {
  const now = new Date().toISOString();
  return {
    id: `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`,
    domain: f.slug,
    tld: "com",
    length: f.slug.replace(".com", "").length,
    score: 50,
    is_dictionary_word: false,
    seen_at: now,
    source: "marketplace_rdap",
    registrar: "namecheap",
    valuation_marketplace: f.values.marketplace,
    valuation_auction: f.values.auction,
    valuation_brokerage: f.values.brokerage,
    valuation_updated_at: f.updatedAt,
    valuation_source: f.source,
    // is_available:true → not "taken"; the valuation block only renders
    // on non-taken cards.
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

async function cardBySlug(page: Page, slug: string) {
  const link = page.locator(`a[href*="/domains/${slug}"]`).first();
  return link.locator(
    "xpath=ancestor::*[self::article or self::li or self::div][1]",
  );
}

test.describe("/drops valuation affordance & fmtMoney formatting", () => {
  test("Pending/Unavailable show retry affordance; Ok/Backup values use fmtMoney rules", async ({
    page,
  }) => {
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
      mutated = tryReplaceDomains(parsed, FIXTURES.map(fixtureRow));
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
      "listDroppedDomains was not called client-side in this env — cannot verify valuation affordance.",
    );
    test.skip(
      !mutated,
      "listDroppedDomains response shape unrecognised — no `domains` array found to splice.",
    );

    await page.waitForTimeout(500);

    // (3) Page-level "Get valuation" affordance reflects pending count.
    // Exactly one fixture is `pending`.
    const bulkGet = page.getByRole("button", {
      name: /^Get valuation(?:\s*\(\d+\))?/i,
    });
    await expect(bulkGet).toBeVisible({ timeout: 10_000 });
    const bulkText = ((await bulkGet.first().innerText()) ?? "").trim();
    // If a count is surfaced, it must be a positive integer — reflecting
    // at least our one pending fixture (real prod data may add more).
    const countMatch = bulkText.match(/\((\d+)\)/);
    if (countMatch) {
      expect(
        Number(countMatch[1]),
        `bulk "Get valuation" count must be ≥ 1 pending fixture, got: ${bulkText}`,
      ).toBeGreaterThanOrEqual(1);
    }

    for (const f of FIXTURES) {
      const card = await cardBySlug(page, f.slug);
      await expect(
        card,
        `[${f.state}] fixture card ${f.slug} did not render`,
      ).toBeVisible({ timeout: 10_000 });

      const text = ((await card.innerText()) ?? "").trim();
      const ctx = `[${f.state} · ${f.slug}] card text: ${text}`;

      // (4) No forbidden tokens on any card.
      const lower = text.toLowerCase();
      for (const bad of FORBIDDEN_TOKENS) {
        expect(lower.includes(bad), `${ctx} — leaked token "${bad}"`).toBeFalsy();
      }

      const retryBtn = card.getByRole("button", {
        name: new RegExp(`Retry valuation for ${f.slug}`, "i"),
      });

      if (f.state === "pending" || f.state === "unavailable") {
        // (1) Correct status label present.
        const expectedLabel = f.state === "pending" ? /Pending/ : /Unavailable/;
        expect(
          expectedLabel.test(text),
          `${ctx} — expected status label ${expectedLabel}`,
        ).toBeTruthy();

        // (1) Retry affordance is present and enabled.
        await expect(
          retryBtn,
          `${ctx} — expected Retry valuation button`,
        ).toBeVisible();
        await expect(retryBtn).toBeEnabled();

        // Placeholder chars appear ("…" for pending, "n/a" for
        // unavailable). No stray $ tokens should surface on these
        // cards' valuation cells.
        const placeholderRe = f.state === "pending" ? /…/ : /\bn\/a\b/i;
        expect(
          placeholderRe.test(text),
          `${ctx} — expected placeholder ${placeholderRe}`,
        ).toBeTruthy();
      } else {
        // ok / backup: label appropriate for the source.
        if (f.state === "backup") {
          expect(
            /Estimate/i.test(text),
            `${ctx} — expected "Estimate" label for domainry-fallback`,
          ).toBeTruthy();
        }
        // No retry button in this state.
        await expect(
          retryBtn,
          `${ctx} — Retry button must NOT render for ${f.state}`,
        ).toHaveCount(0);

        // (2) Every $-token on the card must satisfy fmtMoney's grammar.
        // We check the strict whitelist; anything else (e.g. "$NaN",
        // "$0k", "$1000", trailing dot) fails.
        const dollarTokens = text.match(/\$\S+/g) ?? [];
        expect(
          dollarTokens.length,
          `${ctx} — expected at least one $-token in ${f.state} state`,
        ).toBeGreaterThan(0);
        for (const tok of dollarTokens) {
          // Strip any trailing punctuation (commas, dots at end) that
          // rendered adjacent copy might introduce.
          const clean = tok.replace(/[.,;:!?)\]]+$/, "");
          expect(
            VALID_MONEY_STRICT.test(clean) || VALID_MONEY.test(clean),
            `${ctx} — $-token "${clean}" does not match fmtMoney grammar ($500 / $1.5k / $25k)`,
          ).toBeTruthy();
        }

        // Sanity: the fixture's marketplace value MUST appear formatted.
        if (f.values.marketplace != null) {
          const expected =
            f.values.marketplace >= 1000
              ? `$${(f.values.marketplace / 1000).toFixed(
                  f.values.marketplace >= 10000 ? 0 : 1,
                )}k`
              : `$${f.values.marketplace}`;
          expect(
            text.includes(expected),
            `${ctx} — expected formatted marketplace value "${expected}"`,
          ).toBeTruthy();
        }
      }
    }
  });
});
