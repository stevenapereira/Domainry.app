import { test, expect, type Route } from "@playwright/test";

/**
 * Forces the `/browse` route's `errorComponent` (rendered by
 * `DomainCardGridError`) to appear by making the `listPublicListings`
 * server-function call fail once. Then clicks the Retry button and
 * verifies that:
 *   1. The loader re-runs (a fresh POST to the same server fn is issued).
 *   2. The alert (`role="alert"`) is unmounted after the loader succeeds.
 */

// The TanStack Start server-fn transport lives under `/_serverFn/<b64>`. We
// match on the prefix and then decode the id to confirm it's the
// listPublicListings function.
const SERVER_FN_PREFIX = "/_serverFn/";

function isListPublicListings(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length);
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return decoded.includes("marketplace.functions") && decoded.includes("listPublicListings");
  } catch {
    return false;
  }
}

test("DomainCardGridError retry re-runs the loader and clears the alert", async ({ page }) => {
  let hits = 0;
  let allowSuccess = false;

  // Land on a lightweight page first so we can intercept the server-fn
  // request client-side. Loaders run on the server during the initial SSR
  // response, so `page.route` only affects client-side navigations.
  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });

  await page.route("**/_serverFn/**", async (route: Route) => {
    if (!isListPublicListings(route.request().url())) {
      await route.continue();
      return;
    }
    hits += 1;
    if (!allowSuccess) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Forced failure for e2e test" }),
      });
      return;
    }
    await route.continue();
  });

  // Client-side navigation triggers the loader in the browser, where our
  // route interception applies. Use the header Browse link (SPA nav).
  await page.getByRole("link", { name: /^browse$/i }).first().click();

  // Error boundary should render the accessible alert once TanStack
  // Query exhausts its retries.
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(alert).toContainText(/couldn't load these listings/i);

  const retry = page.getByRole("button", {
    name: /try loading the listings again|retrying/i,
  });
  await expect(retry).toBeEnabled();

  // Flip the interceptor so the retry can succeed, then click Retry.
  allowSuccess = true;
  const hitsBeforeRetry = hits;
  await retry.click();

  // Loader must re-issue the server-fn request (proving `invalidate()` ran,
  // not just `reset()`).
  await expect
    .poll(() => hits, { timeout: 20_000 })
    .toBeGreaterThan(hitsBeforeRetry);

  // Alert should be removed once the loader resolves successfully.
  await expect(page.getByRole("alert")).toHaveCount(0);
});
