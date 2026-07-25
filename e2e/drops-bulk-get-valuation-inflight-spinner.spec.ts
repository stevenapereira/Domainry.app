/**
 * End-to-end: the page-level "Get valuation (N)" bulk button on /drops
 * shows an in-flight spinner and is disabled while the bulk RPC is
 * pending, then returns to its resolved state after the request
 * completes.
 *
 * We inject two Pending fixtures via `listDroppedDomains`, hold the
 * `requestValuations` interceptor open for ~1.5s so the pending state
 * is observable, then assert:
 *
 *   Before click:
 *     - bulk button enabled, Gauge icon rendered, no `.animate-spin`
 *   In-flight:
 *     - bulk button disabled
 *     - Loader2 spinner (`.animate-spin`) visible inside the button
 *     - Gauge icon no longer rendered inside the button
 *     - the RPC has NOT yet resolved at the moment we assert
 *   After resolve:
 *     - spinner gone, button no longer disabled-with-loader
 */
import { test, expect, type Route } from "@playwright/test";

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

const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

const FIXTURES = [
  { id: "00000000-0000-4000-8000-b01111111111", slug: "bulk-spin-alpha.com" },
  { id: "00000000-0000-4000-8000-b02222222222", slug: "bulk-spin-bravo.com" },
];

function fixtureRow(f: (typeof FIXTURES)[number], pending: boolean) {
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

test("/drops — bulk 'Get valuation' shows spinner + disabled while in-flight", async ({ page }) => {
  const BULK_DELAY_MS = 1500;
  let listCount = 0;
  let listMutated = false;
  let bulkStarted = false;
  let bulkResolvedAt = 0;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      listCount += 1;
      const rows = FIXTURES.map((f) => fixtureRow(f, /* pending = */ listCount === 1));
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
        const text = await real.text();
        try { envelope = JSON.parse(text); } catch { envelope = { result: {} }; }
      } catch { envelope = { result: {} }; }
      const result = { updated: FIXTURES.length, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      bulkResolvedAt = Date.now();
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

  const bulkBtn = page.getByRole("button", { name: /^Get valuation\s*\(\d+\)$/ });
  await expect(bulkBtn).toBeVisible({ timeout: 10_000 });

  // Idle state: enabled, Gauge icon, no spinner.
  await expect(bulkBtn).toBeEnabled();
  await expect(bulkBtn.locator(".animate-spin"), "no spinner before click").toHaveCount(0);
  await expect(bulkBtn.locator("svg.lucide-gauge"), "Gauge icon before click").toHaveCount(1);

  const clickedAt = Date.now();
  await bulkBtn.click();

  // In-flight: RPC held open — assert spinner + disabled BEFORE it resolves.
  await expect.poll(() => bulkStarted, { timeout: 3_000 }).toBe(true);

  await expect(bulkBtn, "bulk button disabled while in-flight").toBeDisabled();
  await expect(bulkBtn.locator(".animate-spin"), "spinner visible while in-flight").toHaveCount(1);
  await expect(bulkBtn.locator("svg.lucide-gauge"), "Gauge icon hidden while in-flight").toHaveCount(0);

  // Prove we asserted the pending UI BEFORE the RPC completed.
  expect(bulkResolvedAt, "spinner asserted before RPC resolved").toBe(0);

  // Wait for the RPC to finish.
  await expect.poll(() => bulkResolvedAt, { timeout: BULK_DELAY_MS + 3_000 }).toBeGreaterThan(0);
  expect(bulkResolvedAt - clickedAt, "RPC actually held open").toBeGreaterThanOrEqual(BULK_DELAY_MS - 100);

  // Post-resolve: spinner gone from the button. Note: the button itself may
  // disappear (no pendings left) OR its label/counter may change. Either way,
  // any residual `.animate-spin` on it is a stuck-pending regression.
  await expect
    .poll(async () => await bulkBtn.locator(".animate-spin").count(), {
      timeout: 10_000,
      intervals: [200, 400, 600],
    })
    .toBe(0);
});
