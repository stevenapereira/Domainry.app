/**
 * End-to-end: bulk "Get valuation" is click-idempotent while in-flight.
 *
 * With Pending cards on /drops, hammering the bulk button during the
 * RPC window (delayed 1.5s) must not produce additional
 * `requestValuations` server-function calls. The disabled+aria-busy
 * contract (asserted in drops-retry-valuation-aria-busy.spec.ts) is
 * the mechanism; this spec locks the observable network behaviour:
 * exactly ONE POST fires no matter how many times the user clicks.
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
  { id: "00000000-0000-4000-8000-c10000000001", slug: "bulk-idem-alpha.com" },
  { id: "00000000-0000-4000-8000-c10000000002", slug: "bulk-idem-bravo.com" },
  { id: "00000000-0000-4000-8000-c10000000003", slug: "bulk-idem-charlie.com" },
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

test("/drops — repeated clicks on bulk Get valuation while in-flight fire only ONE requestValuations", async ({ page }) => {
  const BULK_DELAY_MS = 1500;
  let listMutated = false;
  let bulkCalls = 0;
  let bulkStartedAt = 0;
  let bulkResolvedAt = 0;

  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const url = req.url();

    if (isList(url)) {
      const rows = PENDING.map(pendingRow);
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
      bulkCalls += 1;
      if (bulkStartedAt === 0) bulkStartedAt = Date.now();
      await new Promise((r) => setTimeout(r, BULK_DELAY_MS));
      let envelope: unknown = { result: {} };
      try {
        const real = await route.fetch();
        envelope = JSON.parse(await real.text());
      } catch { envelope = { result: {} }; }
      const result = { updated: 0, error: null, fallback: false };
      const replaced = tryReplaceResult(envelope, result);
      bulkResolvedAt = Date.now();
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: replaced ? JSON.stringify(envelope) : JSON.stringify({ result }),
      });
    }

    return route.continue();
  });

  // Also count at the network layer, independent of the route handler,
  // as a belt-and-braces check.
  let networkBulkCount = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && isRequestValuations(req.url())) {
      networkBulkCount += 1;
    }
  });

  await page.getByRole("link", { name: /^drops$/i }).first().click();
  await expect(page).toHaveURL(/\/drops(\?|#|$)/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({ timeout: 15_000 });
  test.skip(!listMutated, "listDroppedDomains response shape unrecognised.");

  const bulk: Locator = page.getByRole("button", { name: /^Get valuation( \(\d+\))?$/i }).first();
  await expect(bulk).toBeVisible({ timeout: 10_000 });
  await expect(bulk).toBeEnabled();

  // Fire the first click and immediately hammer the button while the
  // RPC is in flight. Use `force: true` for the repeat clicks so
  // Playwright doesn't refuse on the [disabled] attribute — we want to
  // simulate an impatient user who clicks anyway, and prove the app
  // still suppresses the extra RPCs.
  await bulk.click();
  await expect.poll(() => bulkStartedAt, { timeout: 3_000 }).toBeGreaterThan(0);
  expect(bulkResolvedAt, "assertions must run while RPC is still in flight").toBe(0);

  // Rapid-fire 8 extra clicks over ~600ms — well within the 1500ms delay.
  for (let i = 0; i < 8; i += 1) {
    await bulk.click({ force: true, trial: false }).catch(() => { /* disabled → intentional no-op */ });
    await page.waitForTimeout(75);
  }

  // Still in flight, still exactly one call.
  expect(bulkResolvedAt, "RPC should not have resolved yet").toBe(0);
  expect(bulkCalls, "route handler saw only one requestValuations call during flight").toBe(1);
  expect(networkBulkCount, "network layer saw only one requestValuations POST during flight").toBe(1);

  // Let the RPC resolve and confirm no extra calls slipped through.
  await expect.poll(() => bulkResolvedAt, { timeout: BULK_DELAY_MS + 3_000 }).toBeGreaterThan(0);
  // Small settle window in case a late click races the resolution.
  await page.waitForTimeout(250);
  expect(bulkCalls, "no additional requestValuations calls after resolution").toBe(1);
  expect(networkBulkCount, "network layer still shows exactly one POST").toBe(1);
});
