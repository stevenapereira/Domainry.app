/**
 * End-to-end: clicking "Retry valuation" on a Pending drop card
 * refreshes the card to either the expected formatted valuation
 * (Humbleworth success) or the correct fallback affordance
 * (Domainry backup estimate) once the request resolves.
 *
 * We intercept two server functions:
 *
 *   listDroppedDomains  — first call returns a single PENDING fixture
 *                         (valuation_updated_at: null, all values null);
 *                         subsequent calls (after retry invalidation)
 *                         return the SAME fixture with a resolved
 *                         valuation baked in.
 *   requestValuations   — the retry click. Responds with a shape that
 *                         drives the success / fallback branch under
 *                         test, then triggers the query invalidation
 *                         that re-fetches listDroppedDomains.
 *
 * We then assert the card:
 *   - initially shows "Pending" + Retry button + "…" placeholders
 *   - after retry, shows the exact formatted valuation (fmtMoney) OR
 *     the "Estimate" fallback label
 *   - no longer surfaces the Retry button in the success/backup states
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";

function decodeServerFnId(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return null;
    const id = path.slice(SERVER_FN_PREFIX.length);
    return Buffer.from(id, "base64").toString("utf8");
  } catch {
    return null;
  }
}

const isList = (url: string) => {
  const d = decodeServerFnId(url);
  return !!d && d.includes("dropped-domains.functions") && d.includes("listDroppedDomains");
};
const isRequestValuations = (url: string) => {
  const d = decodeServerFnId(url);
  return !!d && d.includes("dropped-domains.functions") && d.includes("requestValuations");
};

const FIXTURE_ID = "00000000-0000-4000-8000-abcabcabcabc";
const FIXTURE_SLUG = "e2e-retry-valuation.com";
const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

type ValuationState =
  | { kind: "pending" }
  | {
      kind: "resolved";
      source: "humbleworth" | "domainry-fallback";
      marketplace: number;
      auction: number;
      brokerage: number;
    };

function fixtureRow(state: ValuationState) {
  const now = new Date().toISOString();
  const base = {
    id: FIXTURE_ID,
    domain: FIXTURE_SLUG,
    tld: "com",
    length: FIXTURE_SLUG.replace(".com", "").length,
    score: 50,
    is_dictionary_word: false,
    seen_at: THIRTY_DAYS_AGO, // avoid NEW-ribbon reordering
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
    register_url: `https://example.test/register?d=${FIXTURE_SLUG}`,
  };
  if (state.kind === "pending") {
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
    valuation_marketplace: state.marketplace,
    valuation_auction: state.auction,
    valuation_brokerage: state.brokerage,
    valuation_updated_at: now,
    valuation_source: state.source,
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

function tryReplaceResult(node: unknown, result: unknown): boolean {
  // The TanStack Start server-fn wire wrapper commonly nests the
  // handler return under `result` / `data` / `result.data`. We patch
  // whichever key we find first, mirroring `tryReplaceDomains`.
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  for (const key of ["result", "data"]) {
    if (obj[key] && typeof obj[key] === "object") {
      obj[key] = result;
      return true;
    }
  }
  for (const v of Object.values(obj)) {
    if (tryReplaceResult(v, result)) return true;
  }
  return false;
}

async function cardBySlug(page: Page, slug: string) {
  const link = page.locator(`a[href*="/domains/${slug}"]`).first();
  return link.locator(
    "xpath=ancestor::*[self::article or self::li or self::div][1]",
  );
}

async function runRetryScenario(
  page: Page,
  opts: {
    valuationsResponse: { updated: number; error: string | null; fallback: boolean };
    resolvedFixture: Extract<ValuationState, { kind: "resolved" }>;
  },
) {
  let listCallCount = 0;
  let listIntercepted = false;
  let listMutated = false;
  let retryIntercepted = false;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (method !== "POST") return route.continue();

    if (isList(url)) {
      listIntercepted = true;
      listCallCount += 1;
      const nextCallIsAfterRetry = listCallCount > 1;
      const state: ValuationState = nextCallIsAfterRetry
        ? opts.resolvedFixture
        : { kind: "pending" };

      const response = await route.fetch();
      const bodyText = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        return route.fulfill({ response, body: bodyText });
      }
      const mutated = tryReplaceDomains(parsed, [fixtureRow(state)]);
      listMutated = listMutated || mutated;
      if (!mutated) return route.fulfill({ response, body: bodyText });
      return route.fulfill({
        response,
        contentType: "application/json",
        body: JSON.stringify(parsed),
      });
    }

    if (isRequestValuations(url)) {
      retryIntercepted = true;
      // Return the shape retryValuation.onSuccess expects, wrapped in
      // whatever envelope TanStack Start is currently emitting. We
      // fetch the real response first so we inherit the envelope
      // shape, then swap in our synthetic result. If the endpoint
      // 500s (auth, etc.) we synthesise a minimal envelope so the
      // scenario can still complete.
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
      const replaced = tryReplaceResult(envelope, opts.valuationsResponse);
      const body = replaced
        ? JSON.stringify(envelope)
        : JSON.stringify({ result: opts.valuationsResponse });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body,
      });
    }

    return route.continue();
  });

  await page.getByRole("link", { name: /^drops$/i }).first().click();
  await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: /drops?/i }).first(),
  ).toBeVisible({ timeout: 15_000 });

  return { listIntercepted: () => listIntercepted, listMutated: () => listMutated, retryIntercepted: () => retryIntercepted };
}

test.describe("/drops — Retry valuation refreshes a Pending card", () => {
  test("Humbleworth success: card shows the exact formatted valuation and drops the Retry button", async ({
    page,
  }) => {
    const marketplace = 2500; // fmtMoney → "$2.5k"
    const expectedFormatted = "$2.5k";

    const scenario = await runRetryScenario(page, {
      valuationsResponse: { updated: 1, error: null, fallback: false },
      resolvedFixture: {
        kind: "resolved",
        source: "humbleworth",
        marketplace,
        auction: 1000,
        brokerage: 5000,
      },
    });

    test.skip(!scenario.listIntercepted(), "listDroppedDomains not called client-side.");
    test.skip(!scenario.listMutated(), "listDroppedDomains response shape unrecognised.");

    const card = await cardBySlug(page, FIXTURE_SLUG);
    await expect(card, "pending fixture card must render").toBeVisible({ timeout: 10_000 });

    // Initial state: Pending + Retry visible + "…" placeholder.
    const initialText = ((await card.innerText()) ?? "").trim();
    expect(initialText).toMatch(/Pending/);
    expect(initialText).toMatch(/…/);

    const retryBtn = card.getByRole("button", {
      name: new RegExp(`Retry valuation for ${FIXTURE_SLUG}`, "i"),
    });
    await expect(retryBtn).toBeVisible();

    await retryBtn.click();

    // The mutation must actually have fired.
    await expect
      .poll(() => scenario.retryIntercepted(), { timeout: 5_000 })
      .toBe(true);

    // Poll the card until the resolved formatted value appears.
    await expect
      .poll(
        async () => ((await card.innerText().catch(() => "")) ?? "").trim(),
        { timeout: 15_000, intervals: [250, 500, 750] },
      )
      .toContain(expectedFormatted);

    const finalText = ((await card.innerText()) ?? "").trim();
    // Pending affordance is gone.
    expect(finalText, `after-retry card text: ${finalText}`).not.toMatch(/Pending/);
    // No lingering placeholder.
    expect(finalText).not.toMatch(/…/);
    // Retry button is gone (ok state removes it).
    await expect(retryBtn, "Retry button must disappear on success").toHaveCount(0);
    // Estimate label must NOT appear (humbleworth path, not fallback).
    expect(finalText).not.toMatch(/Estimate/);
  });

  test("Domainry fallback: card shows the backup estimate value and 'Estimate' label", async ({
    page,
  }) => {
    const marketplace = 1500; // fmtMoney → "$1.5k"
    const expectedFormatted = "$1.5k";

    const scenario = await runRetryScenario(page, {
      valuationsResponse: {
        updated: 1,
        error: "Humbleworth unavailable — using backup estimate.",
        fallback: true,
      },
      resolvedFixture: {
        kind: "resolved",
        source: "domainry-fallback",
        marketplace,
        auction: 600,
        brokerage: 3000,
      },
    });

    test.skip(!scenario.listIntercepted(), "listDroppedDomains not called client-side.");
    test.skip(!scenario.listMutated(), "listDroppedDomains response shape unrecognised.");

    const card = await cardBySlug(page, FIXTURE_SLUG);
    await expect(card).toBeVisible({ timeout: 10_000 });

    const retryBtn = card.getByRole("button", {
      name: new RegExp(`Retry valuation for ${FIXTURE_SLUG}`, "i"),
    });
    await expect(retryBtn).toBeVisible();
    await retryBtn.click();

    await expect
      .poll(() => scenario.retryIntercepted(), { timeout: 5_000 })
      .toBe(true);

    await expect
      .poll(
        async () => ((await card.innerText().catch(() => "")) ?? "").trim(),
        { timeout: 15_000, intervals: [250, 500, 750] },
      )
      .toMatch(/Estimate/);

    const finalText = ((await card.innerText()) ?? "").trim();
    expect(finalText, `fallback card text: ${finalText}`).toContain(expectedFormatted);
    expect(finalText).not.toMatch(/Pending/);
    expect(finalText).not.toMatch(/…/);
    // No Retry in the backup state either.
    await expect(retryBtn).toHaveCount(0);
  });
});
