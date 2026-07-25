/**
 * End-to-end test: forced source-ingestion failure stays sanitized.
 *
 * We intercept the server-function RPC fired by clicking "Run now" on
 * a source card in /admin/drops and force it to return a leaky 500 —
 * a body full of Postgres/RLS/stack-trace strings that MUST NOT reach
 * the user verbatim. We then assert:
 *
 *   1. The admin toast that surfaces after the click is a human-readable
 *      error message and contains none of the internal tokens the server
 *      returned.
 *   2. The visible DOM of /admin/drops after the failure contains none
 *      of those tokens.
 *   3. The public /drops page still renders 200 OK afterwards and
 *      exposes none of the tokens.
 *
 * Skips gracefully without an admin session, matching the other
 * admin-gated specs.
 */
import { test, expect, type ConsoleMessage, type Page } from "@playwright/test";

const LEAKY_BODY = JSON.stringify({
  error: {
    message:
      "PGRST301: new row violates row-level security policy for table \"dropped_domains\"\n" +
      "    at handler (/worker/src/lib/drop-sources.functions.ts:142:11)\n" +
      "    at async requireSupabaseAuth (/worker/src/integrations/supabase/auth-middleware.ts:88:3)\n" +
      "postgres: relation \"public.dropped_domains\" column \"foo\" does not exist\n" +
      "service_role bypass attempted",
    code: "PGRST301",
  },
});

const INTERNAL_TOKENS = [
  "pgrst301",
  "pgrst",
  "postgres",
  "row-level security",
  "row level security",
  "service_role",
  "at handler",
  "at async",
  "does not exist",
  "/worker/src/",
  "auth-middleware",
  "drop-sources.functions",
] as const;

function leakedToken(text: string): string | null {
  const lower = text.toLowerCase();
  for (const t of INTERNAL_TOKENS) if (lower.includes(t)) return t;
  return null;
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

test.describe("Forced source-ingestion failure is sanitized", () => {
  test("leaky server error never surfaces to admin or public /drops", async ({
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

    // Locate the Dynadot card and its Run-now button. If the button is
    // disabled (source off / rate-limited), skip — we need to trigger a
    // real click to force the intercepted failure.
    const dynadotCard = page
      .locator("div", { has: page.getByRole("heading", { name: /^dynadot$/i }) })
      .first();
    await expect(dynadotCard).toBeVisible({ timeout: 10_000 });
    const runNow = dynadotCard.getByRole("button", { name: /run now/i });
    const canRun = (await runNow.isEnabled().catch(() => false)) === true;
    test.skip(
      !canRun,
      "Dynadot Run-now button is disabled in this env (source off or rate-limited).",
    );

    // Intercept the FIRST server-function POST that fires after the click
    // and fulfil it with a fabricated leaky 500. We arm the route just
    // before clicking so we don't hijack unrelated background RPCs.
    let armed = true;
    let intercepted = false;
    await page.route(/\/_serverFn\//, async (route) => {
      if (!armed || route.request().method() !== "POST" || intercepted) {
        return route.fallback();
      }
      intercepted = true;
      armed = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: LEAKY_BODY,
      });
    });

    await runNow.click();

    // A toast must appear communicating the failure.
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible({ timeout: 30_000 });
    const toastText = (await toast.textContent())?.trim() ?? "";

    // Assertion 1: the toast is non-empty and carries no internal token.
    expect(toastText.length, "Failure toast was empty").toBeGreaterThan(0);
    const toastLeak = leakedToken(toastText);
    expect(
      toastLeak,
      `Failure toast leaked internal token "${toastLeak}": ${toastText}`,
    ).toBeNull();

    // Give the DOM a beat for any error-panel updates to settle.
    await page.waitForTimeout(500);

    // Assertion 2: nothing on /admin/drops leaks the intercepted body.
    const adminBody = (await page.locator("body").innerText()).slice(0, 40_000);
    const adminLeak = leakedToken(adminBody);
    expect(
      adminLeak,
      `/admin/drops body leaked internal token "${adminLeak}"`,
    ).toBeNull();

    // Tear the intercept back down so /drops loads normally.
    await page.unroute(/\/_serverFn\//);

    // Assertion 3: public /drops still renders 200 OK and stays clean.
    const publicResp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
    expect(publicResp?.ok(), "/drops must respond 200 OK").toBeTruthy();
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });
    const publicBody = (await page.locator("body").innerText()).slice(0, 40_000);
    const publicLeak = leakedToken(publicBody);
    expect(
      publicLeak,
      `/drops body leaked internal token "${publicLeak}"`,
    ).toBeNull();

    // Assertion 4: no console.error carried the intercepted payload
    // through to the browser log surface.
    const noisyConsoleLeaks = consoleErrors
      .map((line) => ({ line, token: leakedToken(line) }))
      .filter((entry) => entry.token !== null);
    expect(
      noisyConsoleLeaks,
      `Console errors leaked internal tokens: ${JSON.stringify(noisyConsoleLeaks, null, 2)}`,
    ).toEqual([]);

    // Sanity: we actually intercepted a request; otherwise the test
    // proves nothing.
    expect(
      intercepted,
      "The Run-now click did not fire a server-function POST — intercept never triggered.",
    ).toBeTruthy();
  });
});
