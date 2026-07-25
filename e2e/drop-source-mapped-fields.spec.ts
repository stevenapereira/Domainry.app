/**
 * End-to-end test: newly ingested /drops listings expose real mapped
 * fields from the source — not placeholders.
 *
 * Flow:
 *   1. Snapshot the domain slugs on /drops.
 *   2. Trigger a "Run now" scan for the Dynadot source (skips when the
 *      source is disabled, rate-limited, or no admin session).
 *   3. Snapshot /drops again and diff for newly appearing slugs.
 *   4. For each new card, assert:
 *        - Domain name renders as a valid host string (label.tld), not
 *          "undefined" / "null" / "N/A" / "—" / empty.
 *        - A status/availability label is present (Available to register,
 *          Currently registered, Rented, Pending, Sold, or a $ price/rent).
 *        - A price OR valuation figure is present (either a $ amount or
 *          an explicit "no valuation yet" affordance — never the raw
 *          placeholder tokens listed below).
 *
 * If run #1 produced no new slugs (rate-limit / empty feed), the spec
 * falls back to auditing the first N cards already on the page so we
 * still lock in the "no placeholder text on public /drops" contract.
 */
import { test, expect, type Page } from "@playwright/test";

const PLACEHOLDER_TOKENS = [
  "undefined",
  "null",
  "nan",
  "[object object]",
  "n/a",
  "tbd",
  "placeholder",
  "todo",
  "xxxx",
  "????",
] as const;

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{2,})+$/i;

function hasPlaceholder(text: string): string | null {
  const lower = text.toLowerCase();
  for (const t of PLACEHOLDER_TOKENS) if (lower.includes(t)) return t;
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

async function runNowOnDynadot(page: Page): Promise<boolean> {
  const card = page
    .locator("div", { has: page.getByRole("heading", { name: /^dynadot$/i }) })
    .first();
  if (!(await card.isVisible({ timeout: 5_000 }).catch(() => false))) return false;
  const runNow = card.getByRole("button", { name: /run now/i });
  if (!(await runNow.isEnabled().catch(() => false))) return false;
  await runNow.click();
  const toast = page.locator("[data-sonner-toast]").first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(750);
  return true;
}

async function collectDropSlugs(page: Page): Promise<string[]> {
  const resp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
  expect(resp?.ok(), "/drops must respond 200 OK").toBeTruthy();
  await expect(
    page.getByRole("heading", { name: /drops?/i }).first(),
  ).toBeVisible({ timeout: 15_000 });

  const hrefs = await page.locator('a[href*="/domains/"]').evaluateAll((els) =>
    (els as HTMLAnchorElement[]).map((el) => el.getAttribute("href") ?? ""),
  );
  return [
    ...new Set(
      hrefs
        .map((h) => h.match(/\/domains\/([^/?#]+)/)?.[1])
        .filter((s): s is string => Boolean(s))
        .map((s) => decodeURIComponent(s).toLowerCase().trim()),
    ),
  ];
}

/**
 * Locate the drop card element for a given slug. The card is the nearest
 * ancestor of the /domains/<slug> anchor that contains status + price
 * text — we walk up a few levels to find something roomy enough.
 */
function cardForSlug(page: Page, slug: string) {
  return page
    .locator(`a[href*="/domains/${slug}"]`)
    .first()
    .locator("xpath=ancestor::*[self::article or self::li or self::div][1]");
}

async function auditCard(page: Page, slug: string): Promise<void> {
  const card = cardForSlug(page, slug);
  await expect(card, `Card for ${slug} must be attached`).toBeVisible({
    timeout: 10_000,
  });
  const text = ((await card.innerText()) ?? "").trim();
  expect(text.length, `Card for ${slug} rendered empty`).toBeGreaterThan(0);

  // 1) Placeholder tokens must not appear anywhere in the rendered card.
  const placeholder = hasPlaceholder(text);
  expect(
    placeholder,
    `Card for ${slug} contains placeholder token "${placeholder}": ${text}`,
  ).toBeNull();

  // 2) The domain name must render literally on the card and match a
  //    real host shape. We accept either the exact slug or a visible
  //    label.tld string.
  const hostMatch = text.match(/\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]{2,}){1,}\b/i);
  expect(hostMatch, `Card for ${slug} has no visible host name`).not.toBeNull();
  expect(
    DOMAIN_RE.test(hostMatch![0]),
    `Card for ${slug} host "${hostMatch![0]}" is not a valid domain shape`,
  ).toBeTruthy();

  // 3) A status/availability label must be present.
  const statusRe =
    /(available to register|currently registered|available|rented|pending|sold|for sale|expiring|dropped)/i;
  expect(
    statusRe.test(text),
    `Card for ${slug} is missing a status/availability label: ${text}`,
  ).toBeTruthy();

  // 4) Price or valuation signal must be present — either a $ amount or
  //    an explicit "no valuation yet" affordance. What we forbid is a
  //    silent gap that reads as a mapping failure.
  const priceOrValuation =
    /\$\s?\d/.test(text) ||
    /(get valuation|no valuation|valuation pending|estimate)/i.test(text);
  expect(
    priceOrValuation,
    `Card for ${slug} is missing price/valuation info: ${text}`,
  ).toBeTruthy();
}

test.describe("Drops cards render mapped fields, not placeholders", () => {
  test("new listings from a source scan show name, status, and price/valuation", async ({
    page,
  }) => {
    const reachable = await isAdminReachable(page);
    test.skip(
      !reachable,
      "No admin session available — this spec requires a signed-in admin user.",
    );

    const before = new Set(await collectDropSlugs(page));

    await isAdminReachable(page);
    await runNowOnDynadot(page);

    const after = await collectDropSlugs(page);
    const newSlugs = after.filter((s) => !before.has(s));

    // Fall back to auditing the first cards if the scan produced no diff
    // (rate-limited / empty feed). The "no placeholder" contract still
    // must hold for whatever /drops is currently showing.
    const toAudit = (newSlugs.length > 0 ? newSlugs : after).slice(0, 8);
    test.skip(
      toAudit.length === 0,
      "No drop cards on /drops to audit in this environment.",
    );

    for (const slug of toAudit) {
      await auditCard(page, slug);
    }
  });
});
