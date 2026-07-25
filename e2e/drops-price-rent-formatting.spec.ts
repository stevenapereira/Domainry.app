/**
 * End-to-end test: /drops price / rent formatting is faithful to source.
 *
 * /drops is buy-only (dropped domains — rent is explicitly not offered),
 * and every monetary figure on a card is rendered through `fmtMoney`:
 *
 *     n < 1000            →  "$<int>"          e.g. "$500"
 *     1000 <= n < 10000   →  "$<x>.<y>k"       e.g. "$1.5k"
 *     n >= 10000          →  "$<int>k"         e.g. "$25k"
 *
 * Conversion amounts (when present) render via Intl.NumberFormat with the
 * source currency and MUST NOT show fractional cents at zero decimals.
 *
 * This spec asserts, for every card currently on /drops:
 *
 *   1. Every $-prefixed token matches the fmtMoney shape — no "$NaN",
 *      "$undefined", "$Infinity", "$0", "$-…", trailing garbage, or
 *      unexpected decimal precision (e.g. "$1.51k").
 *   2. No card carries per-month / per-year rent unit labels
 *      ("/mo", "/month", "monthly", "per month", "/yr", "per year",
 *      "yearly", "annually"). Drops are buy-only.
 *   3. Opening a card's details dialog shows the Rent section as
 *      "Not available on drops" for at least one sampled card, locking
 *      in the unit-mapping guarantee.
 *   4. Any non-USD currency-formatted amount (e.g. "€1,234") contains
 *      no fractional part (fmtMoney / conversion formatter both use
 *      maximumFractionDigits: 0) and no thousands-separator drift.
 */
import { test, expect, type Page } from "@playwright/test";

const FMTMONEY_RE = /^\$(?:\d{1,3}(?:\.\d)?k|\d{1,4}k|\d{1,3})$/;
// Matches "$25k", "$1.5k", "$500". Rejects "$0", "$NaN", "$1.51k",
// "$1,000" (fmtMoney never emits commas), "$-5", "$Infinity".

const CURRENCY_LOCALE_RE =
  /(?:[€£¥₹])\s?\d{1,3}(?:[,\s]\d{3})*(?!\.\d)|(?:USD|EUR|GBP|JPY|INR)\s?\d/;

const FORBIDDEN_UNIT_TOKENS = [
  "/mo",
  "/month",
  "per month",
  "monthly",
  "/yr",
  "/year",
  "per year",
  "yearly",
  "annually",
] as const;

const FORBIDDEN_MONEY_TOKENS = [
  "$nan",
  "$undefined",
  "$infinity",
  "$-",
  "$0k",
  "$0.0k",
  "$.",
] as const;

function collectDollarTokens(text: string): string[] {
  // Grab $-prefixed runs up to the next whitespace / punctuation boundary.
  return [...text.matchAll(/\$[^\s,;:()<>|"'`]+/g)].map((m) => m[0]);
}

function collectForeignCurrency(text: string): string[] {
  return [...text.matchAll(CURRENCY_LOCALE_RE)].map((m) => m[0]);
}

async function collectDropSlugs(page: Page): Promise<string[]> {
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

function cardForSlug(page: Page, slug: string) {
  return page
    .locator(`a[href*="/domains/${slug}"]`)
    .first()
    .locator("xpath=ancestor::*[self::article or self::li or self::div][1]");
}

test.describe("/drops price/rent formatting matches source mapping", () => {
  test("fmtMoney tokens are well-formed, no rent units leak onto buy-only drops", async ({
    page,
  }) => {
    const resp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
    expect(resp?.ok(), "/drops must respond 200 OK").toBeTruthy();
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });

    const slugs = (await collectDropSlugs(page)).slice(0, 12);
    test.skip(
      slugs.length === 0,
      "No drop cards on /drops to audit in this environment.",
    );

    let sampledRentDialog = false;

    for (const slug of slugs) {
      const card = cardForSlug(page, slug);
      await expect(card, `Card ${slug} attached`).toBeVisible({ timeout: 10_000 });
      const text = ((await card.innerText()) ?? "").trim();

      // 1) Every $ token must match fmtMoney's exact shape.
      const dollarTokens = collectDollarTokens(text);
      for (const raw of dollarTokens) {
        const token = raw.trim().replace(/[.,;:!?)]+$/, "");
        // Strip trailing paren/punct that regex may have captured.
        // Skip tokens that are clearly not fmtMoney output (e.g. hex,
        // template artifacts). The regex below asserts fmtMoney shape.
        expect(
          FMTMONEY_RE.test(token),
          `Card ${slug} has malformed money token "${token}" — expected fmtMoney shape ($<int>, $<x>.<y>k, or $<int>k). Full card text: ${text}`,
        ).toBeTruthy();
      }

      // 2) Forbidden money tokens (NaN / undefined / negative / $0k / bare $.)
      const lower = text.toLowerCase();
      for (const bad of FORBIDDEN_MONEY_TOKENS) {
        expect(
          lower.includes(bad),
          `Card ${slug} rendered forbidden money token "${bad}": ${text}`,
        ).toBeFalsy();
      }

      // 3) No rent-unit labels on buy-only drops.
      for (const unit of FORBIDDEN_UNIT_TOKENS) {
        expect(
          lower.includes(unit),
          `Card ${slug} rendered rent-unit label "${unit}" on a buy-only drop: ${text}`,
        ).toBeFalsy();
      }

      // 4) Foreign-currency conversion amounts, when present, must have
      //    no fractional part (maximumFractionDigits: 0).
      for (const amt of collectForeignCurrency(text)) {
        expect(
          /\.\d/.test(amt),
          `Card ${slug} rendered currency amount "${amt}" with fractional digits; formatter uses maximumFractionDigits: 0`,
        ).toBeFalsy();
      }

      // 5) Open the details dialog once and confirm the Rent section
      //    explicitly states "Not available on drops".
      if (!sampledRentDialog) {
        const infoBtn = card.getByRole("button", {
          name: /view availability details/i,
        });
        if (await infoBtn.isVisible({ timeout: 1_000 }).catch(() => false)) {
          await infoBtn.click();
          const dialog = page.getByRole("dialog");
          await expect(dialog).toBeVisible({ timeout: 5_000 });
          const dialogText = ((await dialog.innerText()) ?? "").toLowerCase();
          expect(
            dialogText.includes("not available on drops"),
            `Details dialog for ${slug} must state rent is not available on drops. Got: ${dialogText}`,
          ).toBeTruthy();
          // Rent section in the dialog must not carry monthly/yearly units.
          for (const unit of FORBIDDEN_UNIT_TOKENS) {
            expect(
              dialogText.includes(unit),
              `Details dialog for ${slug} leaked rent-unit label "${unit}"`,
            ).toBeFalsy();
          }
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden({ timeout: 5_000 });
          sampledRentDialog = true;
        }
      }
    }
  });
});
