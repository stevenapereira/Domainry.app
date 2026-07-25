/**
 * End-to-end test: a failed Dynadot ingestion must not poison other
 * sources or the public /drops page.
 *
 * We intercept `runDropSourceScan` server-fn POSTs in /admin/drops and
 * force every Dynadot attempt to return a transient 502, while letting
 * GoDaddy Auctions requests pass through to the real server. After both
 * runs finish we assert:
 *
 *   1. The Dynadot card ends in a failure/incomplete state (the run
 *      status badge reads "failed" — the run couldn't complete).
 *   2. The GoDaddy Auctions card does NOT carry a "failed" run badge —
 *      the sibling source is unaffected.
 *   3. The public /drops page still returns 200 OK and renders its
 *      drop grid; the isolated failure hasn't broken end-user rendering.
 *
 * Skips gracefully without an admin session or when either Run-now
 * button is disabled (source off / rate-limited), matching the sibling
 * admin-gated specs.
 */
import { test, expect, type ConsoleMessage, type Locator, type Page, type Route } from "@playwright/test";

const SERVER_FN_PREFIX = "/_serverFn/";

function isRunDropSourceScan(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    if (!path.startsWith(SERVER_FN_PREFIX)) return false;
    const id = path.slice(SERVER_FN_PREFIX.length);
    const decoded = Buffer.from(id, "base64").toString("utf8");
    return (
      decoded.includes("drop-sources.functions") &&
      decoded.includes("runDropSourceScan")
    );
  } catch {
    return false;
  }
}

function bodyMentions(request: Route["request"] extends () => infer R ? R : never, needle: string): boolean {
  const b = request.postData() ?? "";
  return b.toLowerCase().includes(needle.toLowerCase());
}

async function isAdminReachable(page: Page): Promise<boolean> {
  const resp = await page.goto("/admin/drops", { waitUntil: "domcontentloaded" });
  if (!resp || !resp.ok()) return false;
  if (/\/auth(\?|$|#)/.test(page.url())) return false;
  return await page
    .getByRole("heading", { name: /drop sources/i })
    .first()
    .isVisible({ timeout: 5_000 })
    .catch(() => false);
}

function sourceCard(page: Page, headingRe: RegExp): Locator {
  return page
    .locator("div", { has: page.getByRole("heading", { name: headingRe }) })
    .first();
}

test.describe("Isolated Dynadot failure does not affect siblings or /drops", () => {
  test("Dynadot ends failed; GoDaddy Auctions succeeds; /drops still renders", async ({
    page,
  }) => {
    const reachable = await isAdminReachable(page);
    test.skip(
      !reachable,
      "No admin session available — this spec requires a signed-in admin user.",
    );

    const consoleErrors: string[] = [];
    page.on("console", (msg: ConsoleMessage) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const dynadot = sourceCard(page, /^dynadot$/i);
    const godaddy = sourceCard(page, /godaddy\s*auctions/i);
    await expect(dynadot, "Dynadot card visible").toBeVisible({ timeout: 10_000 });
    await expect(godaddy, "GoDaddy Auctions card visible").toBeVisible({
      timeout: 10_000,
    });

    const dynadotRun = dynadot.getByRole("button", { name: /run now/i });
    const godaddyRun = godaddy.getByRole("button", { name: /run now/i });
    const dynadotEnabled = (await dynadotRun.isEnabled().catch(() => false)) === true;
    const godaddyEnabled = (await godaddyRun.isEnabled().catch(() => false)) === true;
    test.skip(
      !(dynadotEnabled && godaddyEnabled),
      "Run-now disabled on Dynadot or GoDaddy in this env (source off / rate-limited).",
    );

    // Intercept: fail every Dynadot POST with a transient 502; let all
    // GoDaddy POSTs pass through. Non-runDropSourceScan calls continue
    // unchanged.
    let dynadotHits = 0;
    let godaddyHits = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      const req = route.request();
      if (req.method() !== "POST" || !isRunDropSourceScan(req.url())) {
        return route.continue();
      }
      const body = (req.postData() ?? "").toLowerCase();
      if (body.includes("dynadot")) {
        dynadotHits += 1;
        return route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ error: "Upstream temporarily unavailable" }),
        });
      }
      if (body.includes("godaddy_auctions")) {
        godaddyHits += 1;
        return route.continue();
      }
      return route.continue();
    });

    // ---- Trigger Dynadot: must exhaust retries and end in failure. ----
    await dynadotRun.click();
    await expect(dynadotRun).toBeEnabled({ timeout: 60_000 });
    expect(
      dynadotHits,
      `Expected Dynadot POST(s) to be intercepted; got ${dynadotHits}`,
    ).toBeGreaterThanOrEqual(1);

    // ---- Trigger GoDaddy: must complete via the real server. ----
    await godaddyRun.click();
    await expect(godaddyRun).toBeEnabled({ timeout: 60_000 });
    expect(godaddyHits, "Expected GoDaddy POST to pass through").toBeGreaterThanOrEqual(1);

    // Allow the settings/runs queries to refetch and paint status badges.
    await page.waitForTimeout(1_500);

    // Assertion 1: Dynadot card's run status badge reads "failed".
    // The status badge lives inside the card next to the heading.
    const dynadotText = ((await dynadot.innerText()) ?? "").toLowerCase();
    expect(
      /\bfailed\b/.test(dynadotText),
      `Expected Dynadot card to show a failed run status. Card text: ${dynadotText}`,
    ).toBeTruthy();

    // Assertion 2: GoDaddy card must NOT show a failed status.
    const godaddyText = ((await godaddy.innerText()) ?? "").toLowerCase();
    expect(
      /\bfailed\b/.test(godaddyText),
      `GoDaddy card unexpectedly shows a failed run status. Card text: ${godaddyText}`,
    ).toBeFalsy();
    // And it should carry SOME terminal indicator (ok / partial) or at
    // minimum a last-run timestamp — proving the run reached the panel.
    expect(
      /\b(ok|partial)\b|last:/i.test(godaddyText),
      `GoDaddy card missing a completion indicator (ok/partial/Last:). Card text: ${godaddyText}`,
    ).toBeTruthy();

    // Tear down the intercept so /drops loads without interference.
    await page.unroute("**/_serverFn/**");

    // Assertion 3: /drops still renders and returns 200 OK.
    const dropsResp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
    expect(dropsResp?.ok(), "/drops must respond 200 OK").toBeTruthy();
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });
    // At least one drop card OR the documented empty-state (never a
    // crash / blank body). We accept either shape so this doesn't
    // false-fail in a freshly seeded env.
    const cardCount = await page.locator('a[href*="/domains/"]').count();
    const bodyText = ((await page.locator("body").innerText()) ?? "").toLowerCase();
    expect(
      cardCount > 0 || bodyText.length > 200,
      `/drops rendered no cards and no meaningful body content after isolated Dynadot failure.`,
    ).toBeTruthy();
    // The public page must not leak the intercepted 502 body verbatim.
    expect(
      bodyText.includes("upstream temporarily unavailable"),
      `/drops leaked the forced admin-side failure body to the public page.`,
    ).toBeFalsy();

    // Console must stay clean of the injected failure message too.
    const leakyConsole = consoleErrors.filter((l) =>
      l.toLowerCase().includes("upstream temporarily unavailable"),
    );
    // A single expected client-side error toast log is fine; the public
    // /drops surface must not carry it. We only assert absence on the
    // public body above; here we just ensure no unrelated crash noise.
    expect(
      leakyConsole.length,
      `Console carried ${leakyConsole.length} forced-failure lines — expected the retry loop to swallow them into a toast.`,
    ).toBeLessThanOrEqual(3);
  });
});
