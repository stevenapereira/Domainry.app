/**
 * End-to-end test: when a signed-out user clicks Place bid, the redirect
 * to `/auth` MUST carry a `redirect` search param pointing back at the
 * originating bid page, and completing sign-in from that URL MUST land
 * them back on that same page — all without leaking row-level-security
 * wording anywhere along the way.
 *
 * What this locks in (the returnTo contract):
 *   1. Clicking "Place bid" while signed out routes to `/auth` with a
 *      `redirect` search param whose value is the full path+query of the
 *      bid page (e.g. `/domains/<slug>`). A regression that dropped the
 *      param would break the post-login bounce; the assertion here fails
 *      loud instead of the user silently landing on `/dashboard`.
 *   2. The `placeBid` server-fn is called ZERO times during the redirect
 *      (network guard, same shape as the sibling anon specs).
 *   3. With a Supabase session seeded into the browser BEFORE loading
 *      the `/auth?redirect=…` URL, the auth page's own effect (see
 *      `src/routes/auth.tsx` — `search.redirect?.startsWith("/") ?
 *      search.redirect : "/dashboard"`) navigates back to the recorded
 *      bid page, proving the round-trip works end-to-end.
 *   4. Neither the `/auth` surface nor the post-login destination
 *      surfaces any of the forbidden Postgres RLS phrases, even when
 *      the URL carries a hostile `?error=` payload mimicking a leaked
 *      RLS message.
 *
 * Session seeding (see `browser-use` knowledge):
 *   - Uses `LOVABLE_BROWSER_SUPABASE_STORAGE_KEY` +
 *     `LOVABLE_BROWSER_SUPABASE_SESSION_JSON` for the classic client, and
 *     `LOVABLE_BROWSER_SUPABASE_COOKIES_JSON` for the @supabase/ssr cookie
 *     path. Both are restored so whichever the app uses is present.
 *   - When `LOVABLE_BROWSER_AUTH_STATUS !== "injected"`, the sign-in
 *     round-trip step is skipped (with `test.skip`) rather than
 *     hard-failing — the redirect+param+no-RPC assertions still run.
 *
 * Pair with:
 *   - e2e/place-bid-anonymous-signin.spec.ts — desktop anon gate
 *   - e2e/place-bid-anonymous-mobile.spec.ts — mobile anon gate
 *   - e2e/watchlist-anonymous-signin.spec.ts — same contract, watch flow
 */
import { test, expect, type Route, type Page, type BrowserContext } from "@playwright/test";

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
 * Mirrors the helper in the sibling anon specs so all suites resolve the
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

const FORBIDDEN_RLS_PHRASES: RegExp[] = [
  /row-level security/i,
  /row level security/i,
  /permission denied for/i,
  /violates row-level security policy/i,
  /\b42501\b/,
];

async function assertNoRlsLeak(page: Page) {
  const bodyText = await page.locator("body").innerText();
  for (const pattern of FORBIDDEN_RLS_PHRASES) {
    expect(bodyText, `RLS leak detected: ${pattern}`).not.toMatch(pattern);
  }
}

/**
 * Restore the sandbox-provided Supabase session into the current context.
 * Returns true when a session was actually injected.
 */
async function seedSupabaseSession(
  page: Page,
  context: BrowserContext,
): Promise<boolean> {
  const authStatus = process.env.LOVABLE_BROWSER_AUTH_STATUS;
  if (authStatus !== "injected") return false;

  const storageKey = process.env.LOVABLE_BROWSER_SUPABASE_STORAGE_KEY;
  const sessionJson = process.env.LOVABLE_BROWSER_SUPABASE_SESSION_JSON;
  const cookiesJson = process.env.LOVABLE_BROWSER_SUPABASE_COOKIES_JSON;

  if (cookiesJson) {
    try {
      const cookies = JSON.parse(cookiesJson) as Array<Record<string, unknown>>;
      const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })
        ._options?.baseURL ?? "http://localhost:8080";
      for (const c of cookies) (c as { url?: string }).url = baseURL;
      // Playwright's cookie type is stricter; cast through unknown at the boundary.
      await context.addCookies(cookies as unknown as Parameters<BrowserContext["addCookies"]>[0]);
    } catch {
      // Malformed cookie payload — fall back to localStorage-only restore.
    }
  }

  // Establish the app origin first so the localStorage write lands there.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  if (storageKey && sessionJson) {
    await page.evaluate(
      ([key, value]) => window.localStorage.setItem(key as string, value as string),
      [storageKey, sessionJson],
    );
  }
  return Boolean(sessionJson || cookiesJson);
}

test.describe("Anonymous Place bid: returnTo round-trip", () => {
  test("Redirect to /auth carries redirect=<bid page> and no placeBid RPC fires", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");
    const bidPath = `/domains/${slug}`;

    let placeBidHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      if (isPlaceBid(route.request().url())) {
        placeBidHits += 1;
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "placeBid must not be called for anonymous users",
        });
        return;
      }
      return route.continue();
    });

    await page.goto(bidPath, { waitUntil: "domcontentloaded" });
    const placeBidButton = page.getByRole("button", { name: /place bid/i }).first();
    await expect(placeBidButton).toBeVisible({ timeout: 15_000 });
    await placeBidButton.click();

    await page.waitForURL(/\/auth(\?|$|#)/, { timeout: 10_000 });
    const authUrl = new URL(page.url());
    expect(authUrl.pathname).toBe("/auth");

    // The exact contract: `redirect` search param must be present and
    // must point back at the originating bid page (path-only, so
    // auth.tsx's `startsWith("/")` guard accepts it).
    const returnTo = authUrl.searchParams.get("redirect") ?? "";
    expect(returnTo, "Missing returnTo — auth.tsx would bounce to /dashboard")
      .toMatch(/^\/domains\//);
    // Strip trailing query/hash on the recorded value before comparing so a
    // future addition of `?ref=...` on the bid page doesn't break the test.
    expect(returnTo.split(/[?#]/)[0]).toBe(bidPath);

    expect(placeBidHits, "placeBid RPC must not be reachable while signed out").toBe(0);
    await assertNoRlsLeak(page);
  });

  test("Signing in from /auth?redirect=<bid page> lands back on the bid page, RLS-clean", async ({
    page,
    context,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");
    const bidPath = `/domains/${slug}`;

    const seeded = await seedSupabaseSession(page, context);
    test.skip(
      !seeded,
      "No injected Supabase session (LOVABLE_BROWSER_AUTH_STATUS != injected).",
    );

    // Guard: even during the "signed-in bounce" step, no bid should be
    // sent — arriving at the bid page is the success signal, not
    // auto-submitting a bid.
    let placeBidHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      if (isPlaceBid(route.request().url())) {
        placeBidHits += 1;
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "placeBid must not auto-fire during the returnTo bounce",
        });
        return;
      }
      return route.continue();
    });

    // Loading /auth with a valid session triggers the effect in
    // src/routes/auth.tsx that navigates to `search.redirect` when it
    // starts with "/". No form submit needed — the auth page bounces on
    // its own for already-signed-in visitors.
    await page.goto(`/auth?redirect=${encodeURIComponent(bidPath)}`, {
      waitUntil: "domcontentloaded",
    });

    await page.waitForURL(new RegExp(`${bidPath.replace(/[/$]/g, "\\$&")}(\\?|#|$)`), {
      timeout: 15_000,
    });
    expect(new URL(page.url()).pathname).toBe(bidPath);

    // Bid UI should be present again after the bounce (it was the reason
    // for the round-trip in the first place).
    await expect(
      page.getByRole("button", { name: /place bid/i }).first(),
    ).toBeVisible({ timeout: 15_000 });

    expect(placeBidHits, "placeBid must not fire automatically on bounce-back").toBe(0);
    await assertNoRlsLeak(page);
  });

  test("Hostile ?error= on the returnTo /auth URL is sanitised — no RLS leak", async ({
    page,
  }) => {
    // The bounce URL must survive a poisoned error param without ever
    // rendering raw Postgres RLS wording — mirrors the sibling suites'
    // sanitisation coverage but pins it to the returnTo shape.
    const target = `/auth?redirect=${encodeURIComponent(
      "/domains/example",
    )}&error=${encodeURIComponent(
      'new row violates row-level security policy for table "bids" (42501)',
    )}`;
    await page.goto(target, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await assertNoRlsLeak(page);
  });
});
