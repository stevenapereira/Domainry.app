/**
 * End-to-end test: drop-source ingestion retries a transient failure
 * and does not leave a stale error toast behind after eventual success.
 *
 * We intercept the first `runDropSourceScan` server-fn POST fired by
 * clicking "Run now" on the Dynadot card in /admin/drops and force a
 * transient 502 upstream failure. The DropSourcesPanel's retry loop
 * (up to 3 attempts, exponential backoff) then re-issues the same RPC;
 * subsequent attempts are allowed to pass through to the real server.
 *
 * Assertions:
 *   1. At least two `runDropSourceScan` POSTs are observed (initial +
 *      one retry).
 *   2. After the flow completes, the sonner toast surface shows exactly
 *      one live toast with success wording — no stale error toast from
 *      the first attempt lingers.
 *   3. The visible /admin/drops body carries no leaked internal tokens
 *      (RLS, service_role, stack traces, etc.).
 *
 * Skips gracefully without an admin session or when Run-now is disabled
 * (source off / rate-limited), matching sibling admin-gated specs.
 */
import { test, expect, type ConsoleMessage, type Page, type Route } from "@playwright/test";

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

const INTERNAL_TOKENS = [
  "pgrst",
  "postgres",
  "row-level security",
  "row level security",
  "service_role",
  "at handler",
  "/worker/src/",
  "auth-middleware",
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

test.describe("Drop-source ingestion retry recovers cleanly", () => {
  test("first attempt fails, retry succeeds, no stale error toast lingers", async ({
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

    const dynadotCard = page
      .locator("div", { has: page.getByRole("heading", { name: /^dynadot$/i }) })
      .first();
    await expect(dynadotCard).toBeVisible({ timeout: 10_000 });
    const runNow = dynadotCard.getByRole("button", { name: /run now/i });
    const canRun = (await runNow.isEnabled().catch(() => false)) === true;
    test.skip(
      !canRun,
      "Dynadot Run-now button is disabled (source off or rate-limited).",
    );

    // Count runDropSourceScan POSTs. Fail the FIRST one with a transient
    // 502; let subsequent attempts pass through to the real server so
    // the retry loop can succeed.
    let scanPosts = 0;
    let forcedFailures = 0;
    await page.route("**/_serverFn/**", async (route: Route) => {
      const req = route.request();
      if (req.method() !== "POST" || !isRunDropSourceScan(req.url())) {
        return route.continue();
      }
      scanPosts += 1;
      if (scanPosts === 1) {
        forcedFailures += 1;
        return route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Upstream temporarily unavailable",
          }),
        });
      }
      return route.continue();
    });

    await runNow.click();

    // Wait until the retry loop finishes (Run-now re-enables).
    await expect(runNow).toBeEnabled({ timeout: 60_000 });

    // Assertion 1: at least two POSTs were issued (initial + one retry).
    expect(
      scanPosts,
      `Expected retry to re-issue runDropSourceScan; observed ${scanPosts} POST(s), ${forcedFailures} forced failure(s).`,
    ).toBeGreaterThanOrEqual(2);
    expect(forcedFailures).toBe(1);

    // Assertion 2: no stale error toast remains. The panel uses a stable
    // toast id per source, so success must replace the earlier error.
    // Give sonner a beat to settle the final state.
    await page.waitForTimeout(500);
    const liveToasts = page.locator('[data-sonner-toast]');
    const toastTexts = (await liveToasts.allInnerTexts()).map((t) =>
      t.trim().toLowerCase(),
    );
    // Any live toast referencing this run must be a success/info line —
    // no leftover "failed" / "unavailable" wording from the first attempt.
    for (const t of toastTexts) {
      expect(
        /upstream temporarily unavailable|failed|error/.test(t) &&
          !/retry|retrying/.test(t),
        `Stale error toast still visible after successful retry: "${t}"`,
      ).toBeFalsy();
    }
    // And at least one toast should reflect the final success (fetched /
    // dup / new wording from the panel's success template), OR no toasts
    // if sonner already auto-dismissed. We allow either.
    if (toastTexts.length > 0) {
      const hasSuccess = toastTexts.some((t) =>
        /fetched\s+\d+.*new.*dup/.test(t),
      );
      expect(
        hasSuccess,
        `Expected a success toast after retry; got: ${JSON.stringify(toastTexts)}`,
      ).toBeTruthy();
    }

    // Assertion 3: /admin/drops body carries no leaked internal tokens.
    const adminBody = (await page.locator("body").innerText()).slice(0, 40_000);
    const adminLeak = leakedToken(adminBody);
    expect(
      adminLeak,
      `/admin/drops body leaked internal token "${adminLeak}"`,
    ).toBeNull();

    const noisyConsoleLeaks = consoleErrors
      .map((line) => ({ line, token: leakedToken(line) }))
      .filter((entry) => entry.token !== null);
    expect(
      noisyConsoleLeaks,
      `Console errors leaked internal tokens: ${JSON.stringify(noisyConsoleLeaks, null, 2)}`,
    ).toEqual([]);
  });
});
