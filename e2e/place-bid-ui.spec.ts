/**
 * End-to-end tests for placing a bid via the domain page UI.
 *
 * What this covers (the user-facing contract):
 *   1. A successful bid shows the "Bid placed" success toast.
 *   2. A business-rule failure (e.g. "Auction has ended") surfaces the
 *      correct friendly copy from `toFriendlyBidError` — not the raw
 *      RPC message.
 *   3. A raw Postgres RLS failure ("row-level security policy for table
 *      \"bids\"" / code 42501) NEVER leaks its text into the DOM. The
 *      user sees the generic "We couldn't place your bid…" copy, and
 *      no toast, alert, or aria-live region contains "row-level
 *      security", "permission denied", or the raw Postgres code.
 *
 * Strategy — why the test can run without a live signed-in session:
 *   - We seed a synthetic Supabase auth session directly in localStorage
 *     under the well-known `sb-<project-ref>-auth-token` key, with a
 *     far-future `expires_at`. `supabase.auth.getSession()` reads this
 *     entry synchronously without hitting the network, so `useSession`
 *     hydrates a `user`. The synthetic access_token is never sent to
 *     Supabase because we intercept the placeBid RPC before it leaves
 *     the browser.
 *   - We probe `/browse` for an auction listing URL. Auctions come and
 *     go in preview/production so we `test.skip` cleanly when there
 *     are none rather than failing on a data condition.
 *   - We intercept the `placeBid` server-fn POST and fulfill three
 *     different response shapes to cover success + both error paths.
 *
 * Reference: this suite pairs with the unit taxonomy in
 * `src/lib/__tests__/*bid-errors*.test.ts` and the server-side RLS
 * regression in `src/lib/__tests__/place-bid-rls.regression.test.ts`.
 * Together they close the loop from RPC → transport → toast copy.
 */
import { test, expect, type Route, type Page } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";
const PROJECT_REF =
  process.env.VITE_SUPABASE_PROJECT_ID ?? "yjefmrekoiwjjbmlqchg";

/** Match placeBid server-fn requests by decoding the base64 id. */
function isPlaceBid(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length).split("/")[0] ?? "";
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return (
      decoded.includes("marketplace.functions") && decoded.includes("placeBid")
    );
  } catch {
    return false;
  }
}

/** Match getPublicListing server-fn requests by decoding the base64 id. */
function isGetPublicListing(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length).split("/")[0] ?? "";
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return (
      decoded.includes("marketplace.functions") &&
      decoded.includes("getPublicListing")
    );
  } catch {
    return false;
  }
}

/**
 * Seed a synthetic Supabase auth session so `useSession()` returns a
 * user. The token is never validated against Supabase because we
 * intercept the placeBid RPC before it hits the network.
 */
async function seedFakeSession(page: Page) {
  const storageKey = `sb-${PROJECT_REF}-auth-token`;
  const nowSec = Math.floor(Date.now() / 1000);
  const session = {
    access_token: "e2e-fake-access-token",
    refresh_token: "e2e-fake-refresh-token",
    token_type: "bearer",
    expires_in: 3_600,
    expires_at: nowSec + 3_600,
    user: {
      id: "00000000-0000-0000-0000-0000000000e2",
      aud: "authenticated",
      role: "authenticated",
      email: "e2e-bidder@example.com",
      email_confirmed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      identities: [],
    },
  };
  await page.addInitScript(
    ({ key, value }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // ignore — storage may be blocked in exotic sandbox contexts
      }
    },
    { key: storageKey, value: session },
  );
}

/**
 * Find an auction listing slug by scanning the /browse markup for an
 * anchor to /domains/<slug>. Returns null when no listings are present
 * (empty database / all filters off / dev fixture missing).
 */
async function findAuctionSlug(page: Page): Promise<string | null> {
  await page.goto("/browse", { waitUntil: "domcontentloaded" });
  // Give TanStack Query a moment to hydrate cards; some are gated on
  // an image load event which extends beyond DOMContentLoaded.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  const hrefs = await page.$$eval(
    'a[href^="/domains/"]',
    (nodes) => nodes.map((n) => (n as HTMLAnchorElement).getAttribute("href") ?? ""),
  );
  for (const href of hrefs) {
    const slug = href.replace(/^\/domains\//, "").split(/[?#]/)[0];
    if (!slug) continue;
    const url = `/domains/${slug}`;
    const resp = await page.request.get(url).catch(() => null);
    if (!resp || !resp.ok()) continue;
    const html = await resp.text();
    // The Place-bid button only renders on live auction listings.
    if (html.includes("Place bid")) return slug;
  }
  return null;
}

test.describe("Place a bid via the domain page UI", () => {
  test.beforeEach(async ({ page }) => {
    await seedFakeSession(page);
  });

  test("shows the Bid placed toast when the RPC returns success", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");

    let placeBidHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      const url = route.request().url();
      if (!isPlaceBid(url)) return route.continue();
      placeBidHits += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, new_bid: 999_999, result: null }),
      });
    });

    await page.goto(`/domains/${slug}`, { waitUntil: "domcontentloaded" });
    const bidInput = page.locator('input[inputmode="numeric"]').first();
    await expect(bidInput).toBeVisible({ timeout: 15_000 });
    await bidInput.fill("999999");
    await page.getByRole("button", { name: /place bid/i }).click();

    const successToast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /bid placed/i })
      .first();
    await expect(successToast).toBeVisible({ timeout: 10_000 });
    expect(placeBidHits, "placeBid RPC should be called once").toBe(1);
  });

  test("maps a business-rule error to its friendly message", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");

    await page.route("**/_serverFn/**", async (route: Route) => {
      if (!isPlaceBid(route.request().url())) return route.continue();
      // The server fn throws `new Error(friendly.message)`; the client
      // transport re-throws with `Error(await response.text())` when
      // the response is not JSON-shaped success. So we return the raw
      // friendly text as text/plain with a 500 status — which is the
      // wire shape a real business-rule failure produces.
      await route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Auction has ended",
      });
    });

    await page.goto(`/domains/${slug}`, { waitUntil: "domcontentloaded" });
    const bidInput = page.locator('input[inputmode="numeric"]').first();
    await expect(bidInput).toBeVisible({ timeout: 15_000 });
    await bidInput.fill("999999");
    await page.getByRole("button", { name: /place bid/i }).click();

    const toast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /this auction has ended/i })
      .first();
    await expect(toast).toBeVisible({ timeout: 10_000 });
  });

  test("never leaks raw RLS text when the RPC fails with policy 42501", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");

    // Simulate the exact Postgres wire shape for an RLS violation. The
    // client's defence-in-depth mapper in bid-errors.ts must recognise
    // this and swap the raw text for the generic copy.
    const rawRls =
      'new row violates row-level security policy for table "bids"';

    await page.route("**/_serverFn/**", async (route: Route) => {
      if (!isPlaceBid(route.request().url())) return route.continue();
      await route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: rawRls,
      });
    });

    await page.goto(`/domains/${slug}`, { waitUntil: "domcontentloaded" });
    const bidInput = page.locator('input[inputmode="numeric"]').first();
    await expect(bidInput).toBeVisible({ timeout: 15_000 });
    await bidInput.fill("999999");
    await page.getByRole("button", { name: /place bid/i }).click();

    const genericToast = page
      .locator('[data-sonner-toast], [role="status"], [role="alert"]')
      .filter({ hasText: /couldn't place your bid/i })
      .first();
    await expect(genericToast).toBeVisible({ timeout: 10_000 });

    // Nowhere in the visible DOM should the raw RLS phrasing appear.
    // We check the entire body text so a leak into any component
    // (toast, inline alert, aria-live region, error boundary) fails
    // this assertion loudly.
    const bodyText = await page.locator("body").innerText();
    const forbidden = [
      /row-level security/i,
      /row level security/i,
      /permission denied for/i,
      /violates row-level security policy/i,
      /\b42501\b/,
    ];
    for (const pattern of forbidden) {
      expect(bodyText, `RLS leak detected: ${pattern}`).not.toMatch(pattern);
    }
  });
});

// Keep the `isGetPublicListing` helper exported implicitly for future
// tests that want to stub the loader without hitting Supabase. It's
// unused at runtime today but documents the second interception hook.
void isGetPublicListing;
