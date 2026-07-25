/**
 * End-to-end: bulk "Get valuation" a11y loading contract.
 *
 * On /drops, while a bulk valuation request is in flight the button
 * MUST expose a complete, screen-reader-friendly loading state, and
 * MUST clear every indicator once the RPC resolves.
 *
 * Idle:
 *   - enabled
 *   - aria-busy = "false" (or attribute absent)
 *   - Gauge icon visible (`svg.lucide-gauge`)
 *   - Loader2 spinner absent (`.animate-spin`)
 *
 * In-flight:
 *   - disabled (native attribute)
 *   - aria-busy = "true"
 *   - Loader2 spinner visible with `.animate-spin`
 *   - Gauge icon swapped out (not rendered)
 *   - Accessible name still starts with "Get valuation" so SR users
 *     keep context about what is loading (no "Loading…" text swap
 *     that erases the button's purpose)
 *
 * Resolved:
 *   - aria-busy back to "false" (or absent)
 *   - Not disabled purely due to loading state (button may naturally
 *     disable/unmount because pendingIds hit zero — both accepted)
 *   - Spinner cleared everywhere the button still renders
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
  { id: "00000000-0000-4000-8000-d10000000001", slug: "bulk-a11y-alpha.com" },
  { id: "00000000-0000-4000-8000-d10000000002", slug: "bulk-a11y-bravo.com" },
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

async function ariaBusy(loc: Locator): Promise<"true" | "false"> {
  const v = await loc.getAttribute("aria-busy");
  return v === "true" ? "true" : "false";
}

test("/drops — bulk Get valuation exposes complete loading a11y state, then clears it", async ({ page }) => {
  const BULK_DELAY_MS = 1500;
  let listMutated = false;
  let bulkStartedAt = 0;
  let bulkResolvedAt = 0;
  let resolveAfterBulk = false;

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
      if (bulkStartedAt === 0) bulkStartedAt = Date.now();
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

  // ── IDLE ──────────────────────────────────────────────────────────
  await expect(bulk, "bulk button renders").toBeVisible({ timeout: 10_000 });
  await expect(bulk, "idle: enabled").toBeEnabled();
  expect(await ariaBusy(bulk), "idle: aria-busy is false/absent").toBe("false");
  await expect(bulk.locator("svg.lucide-gauge"), "idle: Gauge icon visible").toHaveCount(1);
  await expect(bulk.locator(".animate-spin"), "idle: no spinner").toHaveCount(0);

  const idleName = (await bulk.getAttribute("aria-label")) ?? (await bulk.innerText());
  expect(idleName, "idle: accessible name starts with Get valuation").toMatch(/^Get valuation/i);

  // ── IN-FLIGHT ─────────────────────────────────────────────────────
  await bulk.click();
  await expect.poll(() => bulkStartedAt, { timeout: 3_000 }).toBeGreaterThan(0);
  expect(bulkResolvedAt, "assertions must run while RPC is still in flight").toBe(0);

  await expect(bulk, "in-flight: disabled").toBeDisabled();
  expect(await ariaBusy(bulk), "in-flight: aria-busy is true").toBe("true");
  await expect(bulk.locator(".animate-spin"), "in-flight: spinner visible").toHaveCount(1);
  await expect(bulk.locator("svg.lucide-gauge"), "in-flight: Gauge swapped out").toHaveCount(0);

  const busyName = (await bulk.getAttribute("aria-label")) ?? (await bulk.innerText());
  expect(busyName, "in-flight: accessible name still starts with Get valuation").toMatch(/^Get valuation/i);
  // aria-disabled either matches disabled or is absent — never conflicting.
  const ariaDisabled = await bulk.getAttribute("aria-disabled");
  if (ariaDisabled !== null) expect(ariaDisabled).toBe("true");

  // Final in-flight guard: ensure RPC still hasn't resolved so the
  // preceding assertions are honestly about the loading state.
  expect(bulkResolvedAt, "in-flight assertions ran before resolution").toBe(0);

  // ── RESOLVED ──────────────────────────────────────────────────────
  await expect.poll(() => bulkResolvedAt, { timeout: BULK_DELAY_MS + 3_000 }).toBeGreaterThan(0);

  // aria-busy must clear on every surviving instance of the button.
  await expect
    .poll(async () => {
      const count = await bulk.count();
      if (count === 0) return "gone";
      const busy = await ariaBusy(bulk);
      return busy === "false" ? "cleared" : "still-busy";
    }, { timeout: 5_000 })
    .toMatch(/gone|cleared/);

  // Spinner must be gone from the button (button itself may have
  // unmounted if pendingIds hit zero — treat that as pass).
  await expect
    .poll(async () => {
      const count = await bulk.count();
      if (count === 0) return 0;
      return bulk.locator(".animate-spin").count();
    }, { timeout: 5_000 })
    .toBe(0);
});
