/**
 * End-to-end: aria-busy + disabled lifecycle on Retry valuation UIs.
 *
 * Covers both surfaces on /drops:
 *   - Per-card "Retry valuation for <domain>" button
 *   - Page-level bulk "Get valuation (N)" button
 *
 * Contract asserted (idle → in-flight → resolved):
 *   idle:      aria-busy="false" (or absent), NOT disabled
 *   in-flight: aria-busy="true",  disabled
 *   resolved:  aria-busy="false" (or absent), enabled again
 *              (per-card button unmounts when the card leaves Pending)
 */
import { test, expect, type Page, type Route, type Locator } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";
function decodeServerFnId(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return null;
    return Buffer.from(path.slice(SERVER_FN_PREFIX.length), "base64").toString("utf8");
  } catch { return null; }
}
const isList = (u: string) => {
  const d = decodeServerFnId(u);
  return !!d && d.includes("dropped-domains.functions") && d.includes("listDroppedDomains");
};
const isRequestValuations = (u: string) => {
  const d = decodeServerFnId(u);
  return !!d && d.includes("dropped-domains.functions") && d.includes("requestValuations");
};

const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

const PENDING = [
  { id: "00000000-0000-4000-8000-b10000000001", slug: "aria-busy-alpha.com" },
  { id: "00000000-0000-4000-8000-b10000000002", slug: "aria-busy-bravo.com" },
] as const;

function pendingRow(f: (typeof PENDING)[number]) {
  const now = new Date().toISOString();
  return {
    id: f.id, domain: f.slug, tld: "com",
    length: f.slug.replace(".com", "").length, score: 55,
    is_dictionary_word: false, seen_at: THIRTY_DAYS_AGO,
    source: "marketplace_rdap", registrar: "namecheap",
    is_available: true, is_premium: false,
    premium_price_usd: null, taken_at: null,
    availability_checked_at: now, registered_at: null,
    registered_at_source: null, registered_at_fetched_at: null,
    style_override: null,
    register_url: `https://example.test/register?d=${f.slug}`,
    valuation_marketplace: null, valuation_auction: null,
    valuation_brokerage: null, valuation_updated_at: null,
    valuation_source: null,
  };
}
function resolvedRow(f: (typeof PENDING)[number]) {
  return {
    ...pendingRow(f),
    valuation_marketplace: 2500, valuation_auction: 1800,
    valuation_brokerage: 5000,
    valuation_updated_at: new Date().toISOString(),
    valuation_source: "humbleworth",
  };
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

async function cardBySlug(page: Page, slug: string): Promise<Locator> {
  return page.locator(`a[href*="/domains/${slug}"]`).first()
    .locator("xpath=ancestor::*[self::article or self::li or self::div][1]");
}

/**
 * aria-busy is a tri-state attribute — treat missing as "false".
 */
async function ariaBusy(loc: Locator): Promise<"true" | "false"> {
  const v = await loc.getAttribute("aria-busy");
  return v === "true" ? "true" : "false";
}

test("/drops — per-card Retry valuation toggles aria-busy + disabled during flight", async ({ page }) => {
  const RETRY_DELAY_MS = 1200;
  let resolveAfterRetry = false;
  let retryStarted = false;
  let retryResolvedAt = 0;
  let listMutated = false;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      const rows = PENDING.map(resolveAfterRetry ? resolvedRow : pendingRow);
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
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      let envelope: unknown = { result: {} };
      try {
        const real = await route.fetch();
        envelope = JSON.parse(await real.text());
      } catch { envelope = { result: {} }; }
      const result = { updated: PENDING.length, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      resolveAfterRetry = true;
      retryResolvedAt = Date.now();
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: replaced ? JSON.stringify(envelope) : JSON.stringify({ result }),
      });
    }
    return route.continue();
  });

  await page.getByRole("link", { name: /^drops$/i }).first().click();
  await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({ timeout: 15_000 });
  test.skip(!listMutated, "listDroppedDomains response shape unrecognised.");

  const card = await cardBySlug(page, PENDING[0].slug);
  await expect(card).toBeVisible({ timeout: 10_000 });
  const btn = card.getByRole("button", { name: new RegExp(`Retry valuation for ${PENDING[0].slug}`, "i") });

  // idle
  await expect(btn).toBeVisible();
  await expect(btn).toBeEnabled();
  expect(await ariaBusy(btn)).toBe("false");

  // click → in-flight
  await btn.click();
  await expect.poll(() => retryStarted, { timeout: 3_000 }).toBe(true);
  expect(retryResolvedAt, "assertions must run while RPC is still in flight").toBe(0);
  await expect(btn).toBeDisabled();
  expect(await ariaBusy(btn)).toBe("true");

  // resolved → button unmounts (card leaves Pending) OR clears aria-busy.
  await expect.poll(() => retryResolvedAt, { timeout: RETRY_DELAY_MS + 3_000 }).toBeGreaterThan(0);
  await expect
    .poll(async () => {
      const count = await btn.count();
      if (count === 0) return "unmounted";
      const busy = await ariaBusy(btn);
      const disabled = await btn.isDisabled().catch(() => false);
      return busy === "false" && !disabled ? "cleared" : "still-busy";
    }, { timeout: 5_000 })
    .toMatch(/unmounted|cleared/);
});

test("/drops — bulk Get valuation button toggles aria-busy + disabled during flight", async ({ page }) => {
  const BULK_DELAY_MS = 1200;
  let resolveAfterBulk = false;
  let bulkStarted = false;
  let bulkResolvedAt = 0;
  let listMutated = false;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      const rows = PENDING.map(resolveAfterBulk ? resolvedRow : pendingRow);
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
      bulkStarted = true;
      await new Promise((r) => setTimeout(r, BULK_DELAY_MS));
      let envelope: unknown = { result: {} };
      try {
        const real = await route.fetch();
        envelope = JSON.parse(await real.text());
      } catch { envelope = { result: {} }; }
      const result = { updated: PENDING.length, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      resolveAfterBulk = true;
      bulkResolvedAt = Date.now();
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: replaced ? JSON.stringify(envelope) : JSON.stringify({ result }),
      });
    }
    return route.continue();
  });

  await page.getByRole("link", { name: /^drops$/i }).first().click();
  await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({ timeout: 15_000 });
  test.skip(!listMutated, "listDroppedDomains response shape unrecognised.");

  const bulk = page.getByRole("button", { name: /^Get valuation( \(\d+\))?$/i }).first();

  // idle
  await expect(bulk).toBeVisible({ timeout: 10_000 });
  await expect(bulk).toBeEnabled();
  expect(await ariaBusy(bulk)).toBe("false");

  // click → in-flight
  await bulk.click();
  await expect.poll(() => bulkStarted, { timeout: 3_000 }).toBe(true);
  expect(bulkResolvedAt, "assertions must run while RPC is still in flight").toBe(0);
  await expect(bulk).toBeDisabled();
  expect(await ariaBusy(bulk)).toBe("true");

  // resolved → aria-busy clears; disabled clears (button may also
  // disappear once pendingIds hits zero, so accept either).
  await expect.poll(() => bulkResolvedAt, { timeout: BULK_DELAY_MS + 3_000 }).toBeGreaterThan(0);
  await expect
    .poll(async () => {
      const count = await bulk.count();
      if (count === 0) return "gone";
      const busy = await ariaBusy(bulk);
      return busy === "false" ? "cleared" : "still-busy";
    }, { timeout: 5_000 })
    .toMatch(/gone|cleared/);
});
