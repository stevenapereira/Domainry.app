/**
 * End-to-end test: anonymous users cannot add a domain to a watchlist
 * without signing in, and the sign-in surface leaks NO row-level-security
 * wording along the way.
 *
 * The watchlist UI lives under `/watches` in the `_authenticated` route
 * tree (`src/routes/_authenticated/watches.tsx`), gated by
 * `src/routes/_authenticated/route.tsx` — which calls
 * `supabase.auth.getUser()` in `beforeLoad` and `throw redirect({ to: "/auth",
 * search: { redirect: location.href } })` when there is no session. That
 * guard runs BEFORE the route loader, before the component mounts, and
 * before any `createWatch` server-fn could be dispatched from the page.
 *
 * What this locks in for a signed-out visitor:
 *   1. Navigating to `/watches` (the watchlist surface) as an anonymous
 *      user redirects to `/auth` and preserves the intended destination
 *      via the `redirect` search param, so the post-login bounce works.
 *   2. The `createWatch` server-fn is called ZERO times during the whole
 *      attempt — a regression that removed the `_authenticated` gate, or
 *      exposed a "quick add" button on a public page that bypassed the
 *      redirect, would trip the network guard.
 *   3. The sign-in surface never surfaces the raw Postgres RLS phrasing,
 *      even when the request URL carries a hostile `?error=` param that
 *      mimics what a leaking upstream could inject.
 *
 * Strategy — why we do not need real credentials:
 *   - We never seed a Supabase session; `supabase.auth.getUser()` in the
 *     `_authenticated` `beforeLoad` returns `{ user: null }`, so the
 *     route throws its redirect before rendering anything watch-related.
 *   - We assert the URL change to `/auth` AND fail loud if any
 *     `createWatch` server-fn request escapes to the network.
 *
 * Pair with:
 *   - e2e/place-bid-anonymous-signin.spec.ts — same contract, bid path
 *   - e2e/place-bid-anonymous-mobile.spec.ts — mobile-viewport variant
 */
import { test, expect, type Route, type Page } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";

/** Match createWatch server-fn requests by decoding the base64 id. */
function isCreateWatch(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length).split("/")[0] ?? "";
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return (
      decoded.includes("marketplace.functions") && decoded.includes("createWatch")
    );
  } catch {
    return false;
  }
}

// Phrases that must NEVER surface in the sign-in flow, regardless of
// how the user landed there. Kept in sync with
// place-bid-anonymous-signin.spec.ts so all anon-gate suites drift
// together on RLS-leak hygiene.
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

test.describe("Anonymous watchlist adds are gated at the sign-in flow", () => {
  test("Visiting /watches while signed out redirects to /auth with no createWatch RPC", async ({
    page,
  }) => {
    // Guard: fail loud if createWatch ever leaves the browser for an
    // anonymous user. Fulfil with 500 so the client still sees a failure
    // if the gate ever breaks, but the counter assertion will already
    // have failed the test.
    let createWatchHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      if (isCreateWatch(route.request().url())) {
        createWatchHits += 1;
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "createWatch must not be called for anonymous users",
        });
        return;
      }
      return route.continue();
    });

    // Attempt the watchlist page directly — the `_authenticated`
    // beforeLoad guard is the single choke point for every watchlist
    // entry point (dashboard link, header nav, deep-linked share URL).
    await page.goto("/watches", { waitUntil: "domcontentloaded" });

    // The `_authenticated` gate throws `redirect({ to: "/auth", search:
    // { redirect: location.href } })` before the loader runs, so the URL
    // MUST land on /auth and MUST carry a `redirect` param pointing
    // back at /watches so post-login bounce works.
    await page.waitForURL(/\/auth(\?|$|#)/, { timeout: 10_000 });
    const url = new URL(page.url());
    expect(url.pathname).toBe("/auth");
    const redirectParam = url.searchParams.get("redirect") ?? "";
    expect(
      redirectParam,
      "sign-in redirect must remember the /watches destination",
    ).toMatch(/\/watches(\?|#|$)/);

    expect(
      createWatchHits,
      "createWatch RPC must not be reachable while signed out",
    ).toBe(0);

    // A recognisable sign-in surface — email field, or an obvious
    // "Sign in" heading/button. Tolerates either the email or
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

    // Belt-and-braces: after the sign-in surface has fully rendered, a
    // late-firing effect must not have snuck a createWatch call out.
    expect(
      createWatchHits,
      "createWatch RPC must remain at zero after landing on /auth",
    ).toBe(0);
  });

  test("The /auth surface serving a watchlist redirect never leaks RLS wording", async ({
    page,
  }) => {
    // Directly visiting sign-in with a `redirect` back to /watches must
    // stay clean — the page renders the same form path the anon
    // watchlist attempt lands on.
    await page.goto("/auth?redirect=%2Fwatches", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await assertNoRlsLeak(page);

    // Hostile `?error=` param that mimics what a leaking upstream could
    // inject via the redirect chain — the page must still sanitise or
    // drop it before rendering the sign-in form.
    await page.goto(
      `/auth?redirect=%2Fwatches&error=${encodeURIComponent(
        'new row violates row-level security policy for table "domain_watches" (42501)',
      )}`,
      { waitUntil: "domcontentloaded" },
    );
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await assertNoRlsLeak(page);
  });
});
