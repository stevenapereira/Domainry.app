/**
 * End-to-end: monthly rent pricing on /drops.
 *
 * The /drops surface is intentionally buy-only — dropped domains are
 * registrar-side purchases, not marketplace rentals (see the
 * "Renting isn't offered on domain drops" copy in drops.tsx). So the
 * correct source-currency / unit mapping for every drop is:
 *
 *   - no monthly rent price tokens on the surface
 *   - no "/month", "/mo", or "per month" suffix on any price
 *   - if ANY rent price ever DOES render here (future source that
 *     ships rent inventory into drops), it MUST use "$" + fmtMoney
 *     grammar + "/month" — never a foreign symbol, never "/mo",
 *     never a bare number.
 *
 * We assert this against the live /drops grid AND against every
 * status filter (All / Available / Pending / Taken) so a mapping
 * regression on any subset surfaces here.
 */
import { test, expect, type Page } from "@playwright/test";

// fmtMoney grammar for the amount portion of a rent token.
const MONEY_BODY = /\$(\d{1,3}(?:\.\d)?k|\d{1,3})/;

// Any token that visually reads as "monthly rent" — case-insensitive.
// Covers "/month", "/mo", "per month", "per mo", "monthly".
const RENT_SUFFIX = /\/mo(?:nth)?\b|\bper\s*mo(?:nth)?\b|\bmonthly\b/i;

// A rent PRICE token: a currency-adjacent amount that carries a rent suffix
// within a small window (12 chars) — captures "$25/month", "$1.5k /mo", etc.
const RENT_PRICE_TOKEN = /(?:[€£¥₹₽₩¢]|[A-Z]{0,3}\$|\$)\s?[\d.,]+k?\s*(?:\/mo(?:nth)?\b|\bper\s*mo(?:nth)?\b)/i;

// Foreign currency symbols adjacent to digits — a source-currency mapping
// miss (drops normalizes to USD before display).
const FOREIGN_MONEY_ADJACENT = /[€£¥₹₽₩¢]\s?\d|\d\s?[€£¥₹₽₩¢]/;

async function collectVisibleText(page: Page): Promise<string> {
  // Grab only the drops grid + surrounding card content, not the full page
  // chrome. We fall back to <main> when the grid anchor isn't found so the
  // spec still reports meaningfully.
  const grid = page.locator("#domain-grid, main").first();
  await expect(grid).toBeVisible({ timeout: 15_000 });
  return ((await grid.innerText()) ?? "").trim();
}

async function assertNoRentPricingOn(page: Page, label: string) {
  const text = await collectVisibleText(page);

  // 1. No foreign currency symbol adjacent to digits anywhere in the grid.
  const foreign = text.match(FOREIGN_MONEY_ADJACENT);
  expect(
    foreign,
    `${label}: foreign currency symbol adjacent to digit — source→USD mapping missed: ${foreign?.[0]}`,
  ).toBeNull();

  // 2. Zero rent price tokens (drops is buy-only). If future work
  //    ships rent inventory here, tighten the else branch below.
  const rentTokens = text.match(new RegExp(RENT_PRICE_TOKEN.source, "gi")) ?? [];
  const shortSuffixHits = text.match(new RegExp(RENT_SUFFIX.source, "gi")) ?? [];

  if (rentTokens.length === 0 && shortSuffixHits.length === 0) {
    // Expected outcome: buy-only surface, no rent affordance.
    return;
  }

  // Guard: if a rent token DOES appear, enforce the correct shape rather
  // than silently accepting a bad mapping.
  for (const tok of rentTokens) {
    // Must start with "$" (USD symbol) — not a foreign symbol, not bare.
    expect(
      tok.trimStart().startsWith("$"),
      `${label}: rent token must use USD "$" symbol, got: ${tok}`,
    ).toBe(true);

    // Must carry the canonical "/month" suffix (never "/mo", never "per month").
    expect(
      /\/month\b/i.test(tok),
      `${label}: rent token must use "/month" suffix, got: ${tok}`,
    ).toBe(true);

    // The amount portion must match fmtMoney grammar.
    const amountMatch = tok.match(MONEY_BODY);
    expect(amountMatch, `${label}: rent token missing fmtMoney amount: ${tok}`).not.toBeNull();

    // No $NaN / $0k / $undefined leaks.
    for (const bad of ["$NaN", "$undefined", "$null", "$0k"]) {
      expect(tok, `${label}: rent token must not contain ${bad}: ${tok}`).not.toContain(bad);
    }
  }

  // Every rent-suffix occurrence must belong to a properly-shaped rent token.
  // If we see "/mo" or "per month" without an accompanying full rent token,
  // that's a formatting bug we want surfaced.
  expect(
    shortSuffixHits.length,
    `${label}: rent suffix appeared without a valid rent price token: ${shortSuffixHits.join(", ")}`,
  ).toBe(rentTokens.length);
}

test("/drops — no rent price tokens; if any appear they must be USD + '/month' + fmtMoney", async ({
  page,
}) => {
  await page.goto("/drops", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /drops?/i }).first()).toBeVisible({
    timeout: 15_000,
  });

  // Baseline: default view.
  await assertNoRentPricingOn(page, "default view");

  // Sweep every status filter — a mapping regression may only surface
  // on one subset (e.g. Taken cards rendering historical rent data).
  for (const filterName of ["All", "Available", "Pending", "Taken"]) {
    const chip = page.getByRole("button", { name: new RegExp(`^${filterName}$`, "i") }).first();
    if ((await chip.count()) === 0) continue;
    await chip.click().catch(() => {});
    // Let the grid re-render.
    await page.waitForTimeout(300);
    await assertNoRentPricingOn(page, `filter=${filterName}`);
  }
});
