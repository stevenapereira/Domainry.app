/**
 * End-to-end test (mobile viewport): anonymous users tapping "Place bid"
 * on a phone must be routed to `/auth` without the `placeBid` server-fn
 * ever leaving the browser.
 *
 * Companion to `place-bid-anonymous-signin.spec.ts` — same contract, but
 * pinned to an iPhone 13 device profile so we cover the responsive
 * marketplace UI (mobile card layout, sticky bottom actions, drawer
 * variants of the auction panel).
 *
 * What this locks in for a signed-out mobile visitor:
 *   1. Tapping "Place bid" on a live auction listing routes to `/auth`.
 *   2. The `placeBid` server-fn RPC is called ZERO times — a regression
 *      that quietly re-enabled the RPC for anon users on mobile-only
 *      code paths would trip the network guard.
 *   3. A recognisable sign-in surface renders after the redirect.
 *
 * Why the desktop spec isn't enough:
 *   - Mobile builds use different components in a few places (drawer
 *     instead of dialog, sticky action bar instead of inline button).
 *     A desktop-only assertion could silently miss a broken mobile
 *     handler that bypasses the `if (!user) navigate("/auth")` guard.
 *
 * Pair with:
 *   - e2e/place-bid-anonymous-signin.spec.ts — desktop equivalent
 *   - e2e/place-bid-ui.spec.ts               — signed-in happy path
 */
import { test, expect, devices, type Route, type Page } from "@playwright/test";

// Force iPhone 13 emulation for this whole file, overriding the desktop
// default in playwright.config.ts. Includes touch + mobile user agent so
// the app resolves its mobile layout branches.
test.use({ ...devices["iPhone 13"] });

const SERVER_FN_PREFIX = "/_serverFn/";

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

/**
 * Find an auction listing slug by scanning /browse for `Place bid`.
 * Mirrors the helper in the desktop specs so all suites resolve the
 * same live-auction candidate.
 */
async function findAuctionSlug(page: Page): Promise<string | null> {
  await page.goto("/browse", { waitUntil: "domcontentloaded" });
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
    if (html.includes("Place bid")) return slug;
  }
  return null;
}

test.describe("Anonymous bid attempts on mobile are gated at /auth", () => {
  test("Tapping Place bid on a phone routes to /auth without invoking placeBid", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");

    // Sanity: confirm we really are on a mobile viewport for this run so
    // a config regression that dropped the device override would surface
    // here instead of silently retesting desktop.
    const size = page.viewportSize();
    expect(
      size && size.width <= 500,
      `Expected mobile viewport (<=500px wide) but got ${size?.width}`,
    ).toBeTruthy();

    // Guard: fail loud if placeBid ever leaves the browser for an anon
    // mobile user. We fulfil with 500 so the client still sees a failure
    // if the guard breaks, but the counter assertion will already have
    // failed the test.
    let placeBidHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      if (isPlaceBid(route.request().url())) {
        placeBidHits += 1;
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "placeBid must not be called for anonymous mobile users",
        });
        return;
      }
      return route.continue();
    });

    await page.goto(`/domains/${slug}`, { waitUntil: "domcontentloaded" });

    // Mobile layouts sometimes render a sticky action bar with the same
    // accessible name — `.first()` keeps us resilient to that.
    const placeBidButton = page
      .getByRole("button", { name: /place bid/i })
      .first();
    await expect(placeBidButton).toBeVisible({ timeout: 15_000 });
    // `tap()` exercises the touch handler path on the mobile emulation
    // profile rather than reusing the desktop click semantics.
    await placeBidButton.tap();

    // The route handler navigates to /auth synchronously via TanStack Router.
    await page.waitForURL(/\/auth(\?|$|#)/, { timeout: 10_000 });
    expect(
      placeBidHits,
      "placeBid RPC must not be reachable while signed out on mobile",
    ).toBe(0);

    // A recognisable sign-in surface — either the email field, or an
    // obvious "Sign in" heading/button. Tolerates either the email or
    // Google-only variant of the auth page on mobile.
    const signInSurface = page
      .locator(
        [
          'input[type="email"]',
          'input[name="email"]',
          'button:has-text("Sign in")',
          'button:has-text("Continue with Google")',
          'h1:has-text("Sign in")',
          'h2:has-text("Sign in")',
        ].join(", "),
      )
      .first();
    await expect(signInSurface).toBeVisible({ timeout: 10_000 });

    // Final belt-and-braces check after the sign-in surface has rendered:
    // no late-firing effect should have snuck a placeBid call out.
    expect(
      placeBidHits,
      "placeBid RPC must remain at zero after landing on /auth",
    ).toBe(0);
  });
});
