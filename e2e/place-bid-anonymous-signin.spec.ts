/**
 * End-to-end tests: anonymous users must be sent to the sign-in flow
 * before they can place a bid, and the sign-in flow itself must never
 * expose raw row-level-security wording.
 *
 * What this locks in (the user-facing contract for a signed-out visitor):
 *   1. Clicking "Place bid" on a live auction listing while signed out
 *      routes them to the app's sign-in surface (`/auth`) — the placeBid
 *      server-fn is NEVER called, so no RLS violation can be produced
 *      server-side by an anonymous click.
 *   2. Nowhere in the sign-in flow (form, headings, toasts, aria-live
 *      regions, error boundary output) does the raw Postgres RLS
 *      phrasing leak — even if the caller landed here from a failed
 *      protected action. Same forbidden-phrase list as
 *      `place-bid-ui.spec.ts` so both suites drift together.
 *
 * Strategy — why the test does not need real credentials:
 *   - We do NOT seed a Supabase session. `useSession()` returns
 *     `{ user: null }`, so `src/routes/domains.$slug.tsx` hits the
 *     `if (!user) { navigate({ to: "/auth" }); return; }` branch on
 *     line ~348 the moment Place bid is clicked.
 *   - We assert `navigate` fired by watching for the URL change to
 *     `/auth` AND fail loud if any placeBid server-fn request escapes
 *     to the network — a regression that quietly re-enabled the RPC
 *     for anon users would trip that guard.
 *   - Auctions come and go in preview/production, so we `test.skip`
 *     cleanly (same pattern as place-bid-ui.spec.ts) when no live
 *     auction listing is browseable.
 *
 * Pair with:
 *   - e2e/place-bid-ui.spec.ts        — signed-in happy path + error copy
 *   - src/lib/__tests__/bid-errors*   — friendly-message taxonomy unit
 */
import { test, expect, type Route, type Page } from "@playwright/test";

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
 * Mirrors the helper in place-bid-ui.spec.ts so both suites resolve
 * the same live-auction candidate.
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

// Phrases that must NEVER surface in the sign-in flow, regardless of
// how the user landed there. Kept in sync with place-bid-ui.spec.ts.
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
    expect(bodyText, `RLS leak detected on sign-in surface: ${pattern}`)
      .not.toMatch(pattern);
  }
}

test.describe("Anonymous bid attempts are gated at the sign-in flow", () => {
  test("Place bid as an anonymous user routes to /auth without invoking the RPC", async ({
    page,
  }) => {
    const slug = await findAuctionSlug(page);
    test.skip(!slug, "No live auction listings available in this environment.");

    // Guard: fail loud if placeBid ever leaves the browser for an anon user.
    let placeBidHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      if (isPlaceBid(route.request().url())) {
        placeBidHits += 1;
        // Fulfil with a 500 so the client sees a failure, but the test
        // will already have failed on the counter.
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "placeBid should not be called for anonymous users",
        });
        return;
      }
      return route.continue();
    });

    await page.goto(`/domains/${slug}`, { waitUntil: "domcontentloaded" });

    const placeBidButton = page.getByRole("button", { name: /place bid/i });
    await expect(placeBidButton).toBeVisible({ timeout: 15_000 });
    await placeBidButton.click();

    // The route handler navigates to /auth synchronously via TanStack Router.
    await page.waitForURL(/\/auth(\?|$|#)/, { timeout: 10_000 });
    expect(placeBidHits, "placeBid RPC must not be reachable while signed out")
      .toBe(0);

    // A recognisable sign-in surface — either the email field, or an
    // obvious "Sign in" heading/button. Tolerates either the email or
    // Google-only variant of the auth page.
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

    await assertNoRlsLeak(page);
  });

  test("The /auth surface itself never contains raw RLS wording", async ({
    page,
  }) => {
    // Directly visiting sign-in must be clean too — even if a future
    // change starts pre-populating an error banner from a redirect
    // `?error=` param, the raw Postgres wording must not survive.
    await page.goto("/auth", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await assertNoRlsLeak(page);

    // And with a hostile error param that mimics what a leaking
    // upstream could feed the query string, the page must still
    // sanitise or drop it before rendering.
    await page.goto(
      `/auth?error=${encodeURIComponent(
        'new row violates row-level security policy for table "bids" (42501)',
      )}`,
      { waitUntil: "domcontentloaded" },
    );
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await assertNoRlsLeak(page);
  });
});
