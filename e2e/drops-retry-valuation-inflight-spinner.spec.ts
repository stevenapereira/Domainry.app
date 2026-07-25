/**
 * End-to-end: clicking per-card "Retry valuation" shows an in-flight
 * spinner/disabled state while the RPC is pending, then the card
 * updates to the correct fmtMoney value once the request resolves.
 *
 * Strategy
 * --------
 * 1. Intercept `listDroppedDomains` and inject one Pending fixture on
 *    the first call, then the resolved (Humbleworth $2.5k) fixture
 *    on every subsequent call.
 * 2. Intercept `requestValuations` and DELAY fulfilling for ~1500ms
 *    so the in-flight state is observable via Playwright's polling.
 * 3. Click Retry, then immediately assert:
 *      - the button is disabled while pending
 *      - the button contains an `animate-spin` node (Loader2 spinner)
 *      - the TrendingUp icon is no longer rendered inside the button
 * 4. After the interceptor resolves, assert:
 *      - card shows the exact expected `$2.5k` token
 *      - the Retry button disappears (state → ok)
 *      - no lingering Pending / … placeholder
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

const FIXTURE_ID = "00000000-0000-4000-8000-deadbeefcafe";
const FIXTURE_SLUG = "e2e-retry-spinner.com";
const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

function fixtureRow(pending: boolean) {
  const now = new Date().toISOString();
  const base = {
    id: FIXTURE_ID,
    domain: FIXTURE_SLUG,
    tld: "com",
    length: FIXTURE_SLUG.replace(".com", "").length,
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
    register_url: `https://example.test/register?d=${FIXTURE_SLUG}`,
  };
  return pending
    ? { ...base, valuation_marketplace: null, valuation_auction: null, valuation_brokerage: null, valuation_updated_at: null, valuation_source: null }
    : { ...base, valuation_marketplace: 2500, valuation_auction: 900, valuation_brokerage: 5000, valuation_updated_at: now, valuation_source: "humbleworth" };
}

function tryReplaceDomains(node: unknown, replacement: unknown[]): boolean {
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj.domains)) { obj.domains = replacement; return true; }
  for (const v of Object.values(obj)) if (tryReplaceDomains(v, replacement)) return true;
  return false;
}
function tryReplaceResult(node: unknown, result: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const obj = node as Record<string, unknown>;
  for (const key of ["result", "data"]) {
    if (obj[key] && typeof obj[key] === "object") { obj[key] = result; return true; }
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

test("/drops — Retry valuation shows in-flight spinner then updates to fmtMoney value", async ({ page }) => {
  const RETRY_DELAY_MS = 1500;
  let listCount = 0;
  let listMutated = false;
  let retryStarted = false;
  let retryResolvedAt = 0;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      listCount += 1;
      const rows = [fixtureRow(/* pending = */ listCount === 1)];
      const response = await route.fetch();
      const text = await response.text();
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { return route.fulfill({ response, body: text }); }
      const mutated = tryReplaceDomains(parsed, rows);
      listMutated = listMutated || mutated;
      if (!mutated) return route.fulfill({ response, body: text });
      return route.fulfill({ response, contentType: "application/json", body: JSON.stringify(parsed) });
    }

    if (isRequestValuations(url)) {
      retryStarted = true;
      // Hold the RPC open so the client renders its pending state.
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      let envelope: unknown = { result: {} };
      try {
        const real = await route.fetch();
        const text = await real.text();
        try { envelope = JSON.parse(text); } catch { envelope = { result: {} }; }
      } catch { envelope = { result: {} }; }
      const result = { updated: 1, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      retryResolvedAt = Date.now();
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
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({ timeout: 15_000 });

  test.skip(!listMutated, "listDroppedDomains response shape unrecognised.");

  const card = await cardBySlug(page, FIXTURE_SLUG);
  await expect(card).toBeVisible({ timeout: 10_000 });

  const retryBtn = card.getByRole("button", {
    name: new RegExp(`Retry valuation for ${FIXTURE_SLUG}`, "i"),
  });
  await expect(retryBtn).toBeVisible();

  // Sanity: idle state has TrendingUp icon (lucide-trending-up).
  await expect(retryBtn).toBeEnabled();
  await expect(retryBtn.locator(".animate-spin"), "no spinner before click").toHaveCount(0);
  await expect(retryBtn.locator("svg.lucide-trending-up"), "trending-up icon before click").toHaveCount(1);

  const clickedAt = Date.now();
  await retryBtn.click();

  // In-flight assertions — the RPC is being held open for RETRY_DELAY_MS.
  await expect
    .poll(() => retryStarted, { timeout: 3_000 })
    .toBe(true);

  await expect(retryBtn, "button disabled while in-flight").toBeDisabled();
  await expect(retryBtn.locator(".animate-spin"), "spinner visible while in-flight").toHaveCount(1);
  await expect(retryBtn.locator("svg.lucide-trending-up"), "trending-up hidden while in-flight").toHaveCount(0);

  // Confirm we observed the spinner BEFORE the RPC resolved.
  expect(retryResolvedAt, "spinner asserted before RPC resolved").toBe(0);

  // Wait for the RPC to resolve.
  await expect
    .poll(() => retryResolvedAt, { timeout: RETRY_DELAY_MS + 3_000 })
    .toBeGreaterThan(0);
  expect(retryResolvedAt - clickedAt, "server-fn held open the expected time").toBeGreaterThanOrEqual(RETRY_DELAY_MS - 100);

  // Card updates to the resolved fmtMoney value.
  await expect
    .poll(async () => ((await card.innerText().catch(() => "")) ?? "").trim(), {
      timeout: 15_000,
      intervals: [200, 400, 600],
    })
    .toContain("$2.5k");

  const finalText = ((await card.innerText()) ?? "").trim();
  expect(finalText, `after-resolve card text: ${finalText}`).not.toMatch(/Pending/);
  expect(finalText).not.toMatch(/…/);
  for (const bad of ["$NaN", "$undefined", "$0k"]) {
    expect(finalText).not.toContain(bad);
  }

  // Retry button gone in the resolved (ok) state.
  await expect(retryBtn, "Retry button removed on success").toHaveCount(0);
});
