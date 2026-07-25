/**
 * End-to-end test: drop-source ingestion is idempotent.
 *
 * Runs the same source scan twice from /admin/drops (Sources panel) and
 * verifies the public /drops page does not gain duplicate listings —
 * i.e. the second run either short-circuits (rate-limit) or de-duplicates
 * against the UNIQUE constraint + normalize_dropped_domain() trigger on
 * public.dropped_domains.
 *
 * Environment contract:
 *   - Requires an authenticated admin session; skips gracefully otherwise,
 *     matching the other admin-gated e2e specs.
 *   - Uses the Dynadot source as the sample (same as drop-source-ingestion.spec.ts).
 *
 * What this locks in:
 *   1. Two consecutive "Run now" clicks never leak internal error tokens.
 *   2. The set of domain slugs rendered on /drops after run #2 is a
 *      superset of the set after run #1, with NO domain appearing more
 *      than once in either snapshot.
 *   3. The public page continues to respond 200 OK across both runs.
 */
import { test, expect, type ConsoleMessage, type Page } from "@playwright/test";

const INTERNAL_ERROR_TOKENS = [
  "supabase",
  "postgres",
  "postgrest",
  "pgrst",
  "service_role",
  "rls",
  "row-level security",
  "row level security",
  "policy",
  "stack trace",
  "at handler",
  "at async",
  "does not exist",
] as const;

function containsInternalToken(text: string): string | null {
  const lower = text.toLowerCase();
  for (const t of INTERNAL_ERROR_TOKENS) {
    if (lower.includes(t)) return t;
  }
  return null;
}

async function isAdminReachable(page: Page): Promise<boolean> {
  const resp = await page.goto("/admin/drops", { waitUntil: "domcontentloaded" });
  if (!resp || !resp.ok()) return false;
  if (/\/auth(\?|$|#)/.test(page.url())) return false;
  const heading = page.getByRole("heading", { name: /drop sources/i }).first();
  return await heading.isVisible({ timeout: 5_000 }).catch(() => false);
}

/**
 * Collect the domain names rendered as cards on /drops. We match on
 * anchors whose href points at /domains/<slug> — the canonical drop-card
 * link — and normalize to lowercase for a stable comparison key.
 */
async function collectPublicDropDomains(page: Page): Promise<string[]> {
  const resp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
  expect(resp?.ok(), "/drops must respond 200 OK").toBeTruthy();
  await expect(
    page.getByRole("heading", { name: /drops?/i }).first(),
  ).toBeVisible({ timeout: 15_000 });

  const bodyText = (await page.locator("body").innerText()).slice(0, 20_000);
  const bodyLeak = containsInternalToken(bodyText);
  expect(bodyLeak, `/drops body leaked internal token "${bodyLeak}"`).toBeNull();

  const hrefs = await page.locator('a[href*="/domains/"]').evaluateAll((els) =>
    (els as HTMLAnchorElement[])
      .map((el) => el.getAttribute("href") ?? "")
      .filter((h) => /\/domains\/[^/?#]+/.test(h)),
  );

  const slugs = hrefs
    .map((h) => {
      const m = h.match(/\/domains\/([^/?#]+)/);
      return m ? decodeURIComponent(m[1]).toLowerCase().trim() : "";
    })
    .filter(Boolean);

  return slugs;
}

async function runNowOnDynadot(page: Page): Promise<{ ran: boolean; toastText: string }> {
  const reachable = await isAdminReachable(page);
  if (!reachable) return { ran: false, toastText: "" };

  const dynadotCard = page
    .locator("div", { has: page.getByRole("heading", { name: /^dynadot$/i }) })
    .first();
  await expect(dynadotCard).toBeVisible({ timeout: 10_000 });

  const runNow = dynadotCard.getByRole("button", { name: /run now/i });
  const canRun = (await runNow.isEnabled().catch(() => false)) === true;
  if (!canRun) return { ran: false, toastText: "" };

  await runNow.click();
  const toast = page.locator("[data-sonner-toast]").first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  const toastText = (await toast.textContent())?.trim() ?? "";

  const leak = containsInternalToken(toastText);
  expect(leak, `Toast leaked internal token "${leak}": ${toastText}`).toBeNull();

  // Give the toast time to dismiss so the next click isn't intercepted.
  await page.waitForTimeout(500);
  return { ran: true, toastText };
}

test.describe("Drop-source ingestion is idempotent across repeated runs", () => {
  test("running the same source twice does not create duplicates on /drops", async ({ page }) => {
    const reachable = await isAdminReachable(page);
    test.skip(
      !reachable,
      "No admin session available — this spec requires a signed-in admin user.",
    );

    const consoleErrors: string[] = [];
    page.on("console", (msg: ConsoleMessage) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // Run #1 — best-effort trigger. If the source is disabled or the
    // 5-minute rate-limit is already active, `ran` is false and we still
    // proceed to the duplicate-check on whatever inventory exists.
    await runNowOnDynadot(page);
    const firstSnapshot = await collectPublicDropDomains(page);

    // Run #2 — this SHOULD hit the per-source rate limiter OR complete
    // without inserting duplicate rows (UNIQUE + normalize_dropped_domain
    // trigger on public.dropped_domains). Either way, the public page
    // must not gain duplicate slugs.
    await runNowOnDynadot(page);
    const secondSnapshot = await collectPublicDropDomains(page);

    // Assertion 1: neither snapshot contains a duplicate slug.
    for (const [label, snapshot] of [
      ["after run #1", firstSnapshot],
      ["after run #2", secondSnapshot],
    ] as const) {
      const counts = new Map<string, number>();
      for (const slug of snapshot) counts.set(slug, (counts.get(slug) ?? 0) + 1);
      const dupes = [...counts.entries()].filter(([, n]) => n > 1);
      expect(
        dupes,
        `/drops rendered duplicate domain(s) ${label}: ${JSON.stringify(dupes)}`,
      ).toEqual([]);
    }

    // Assertion 2: run #2's rendered set is a superset of run #1's.
    // (Ingestion only adds; it never silently drops previously-shown
    // domains.) We compare unique sets to tolerate ordering changes.
    const firstSet = new Set(firstSnapshot);
    const secondSet = new Set(secondSnapshot);
    const missing = [...firstSet].filter((s) => !secondSet.has(s));
    expect(
      missing,
      `/drops lost domains between run #1 and run #2: ${JSON.stringify(missing)}`,
    ).toEqual([]);

    // Assertion 3: no console errors leaked internal tokens across the flow.
    const meaningfulConsoleLeaks = consoleErrors
      .map((line) => ({ line, token: containsInternalToken(line) }))
      .filter((entry) => entry.token !== null);
    expect(
      meaningfulConsoleLeaks,
      `Console errors leaked internal tokens: ${JSON.stringify(meaningfulConsoleLeaks, null, 2)}`,
    ).toEqual([]);
  });
});
