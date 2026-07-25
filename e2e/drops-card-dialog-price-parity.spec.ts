/**
 * End-to-end test: the price token displayed on each /drops card must
 * exactly match the price token shown when the listing's details dialog
 * is opened — same digits, same formatting, no rounding drift.
 *
 * Approach:
 *   1. Load /drops and wait for cards to hydrate.
 *   2. For up to 12 cards, capture every `$…` token rendered inside the
 *      card (valuations, premium price hint, etc.).
 *   3. Open the card's details dialog via its Info button.
 *   4. Capture every `$…` token rendered inside the dialog.
 *   5. Enforce three invariants:
 *        a. Every price token on both surfaces conforms to fmtMoney
 *           (`$500`, `$1.5k`, `$25k`) — never `$NaN`, `$undefined`,
 *           `$0k`, `$-…`, or trailing `.`.
 *        b. No token drift: every `$…` token that appears in the dialog
 *           must appear verbatim in the card set (drops dialogs never
 *           invent new prices — they render the same values), OR the
 *           dialog carries zero price tokens (non-premium drop — the
 *           dialog is intentionally price-free and there's nothing to
 *           compare).
 *        c. Placeholder tokens (`undefined`, `null`, `NaN`, `????`) must
 *           not appear in either surface.
 *
 * Skips gracefully when /drops renders no cards (fresh env) and closes
 * each dialog before advancing so we never stack Radix portals.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const MONEY_TOKEN = /\$-?\d[\d.,]*k?/gi;
// fmtMoney only ever emits `$<int>` under 1000, `$<x.y>k` for 1_000–9_999,
// or `$<int>k` at 10_000+. Anything else is a formatting bug.
const VALID_MONEY = /^\$(?:\d{1,3}|\d{1,3}(?:,\d{3})+|\d\.\d)k?$|^\$\d{1,3}$/;
const PLACEHOLDER_TOKENS = ["undefined", "null", "NaN", "$NaN", "$undefined", "????"];

function extractMoneyTokens(text: string): string[] {
  const matches = text.match(MONEY_TOKEN);
  if (!matches) return [];
  // De-dupe while preserving order; comparisons run over unique sets.
  return Array.from(new Set(matches));
}

async function safeInner(locator: Locator): Promise<string> {
  try {
    return (await locator.innerText({ timeout: 2_000 })) ?? "";
  } catch {
    return "";
  }
}

test.describe("/drops price parity: card vs. details dialog", () => {
  test("every card's price token matches its dialog exactly (formatting + digits)", async ({
    page,
  }: {
    page: Page;
  }) => {
    const resp = await page.goto("/drops", { waitUntil: "domcontentloaded" });
    expect(resp?.ok(), "/drops must respond 200 OK").toBeTruthy();

    // Wait for the grid to hydrate. Cards are the ancestors of the
    // per-card "View availability details for …" Info buttons.
    const infoButtons = page.getByRole("button", {
      name: /view availability details for /i,
    });
    await infoButtons.first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined);

    const totalCards = await infoButtons.count();
    test.skip(
      totalCards === 0,
      "No drop cards rendered in this environment — nothing to compare.",
    );

    const sampleSize = Math.min(totalCards, 12);
    const failures: string[] = [];

    for (let i = 0; i < sampleSize; i += 1) {
      const infoBtn = infoButtons.nth(i);
      // Resolve the card container: the closest ancestor that renders the
      // domain label + Info button. `article` is used in the grid, but
      // fall back to a scoped ancestor if the template shifts.
      const card =
        (await infoBtn.locator("xpath=ancestor::article[1]").count()) > 0
          ? infoBtn.locator("xpath=ancestor::article[1]").first()
          : infoBtn.locator("xpath=ancestor::*[self::div or self::li][1]").first();

      const cardText = await safeInner(card);
      if (!cardText) continue;

      const cardTokens = extractMoneyTokens(cardText);

      // Invariant (a) for the card side.
      for (const tok of cardTokens) {
        if (!VALID_MONEY.test(tok)) {
          failures.push(`Card #${i} rendered malformed price token "${tok}". Card text: ${cardText.slice(0, 300)}`);
        }
      }
      // Invariant (c) — placeholders on the card.
      for (const bad of PLACEHOLDER_TOKENS) {
        if (cardText.includes(bad)) {
          failures.push(`Card #${i} leaked placeholder "${bad}". Card text: ${cardText.slice(0, 300)}`);
        }
      }

      // Open the details dialog for this card.
      await infoBtn.scrollIntoViewIfNeeded().catch(() => undefined);
      await infoBtn.click({ trial: false });
      const dialog = page.getByRole("dialog").last();
      const opened = await dialog.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
      if (!opened) {
        failures.push(`Card #${i}: details dialog never opened.`);
        continue;
      }

      const dialogText = await safeInner(dialog);
      const dialogTokens = extractMoneyTokens(dialogText);

      // Invariant (a) for the dialog side.
      for (const tok of dialogTokens) {
        if (!VALID_MONEY.test(tok)) {
          failures.push(`Card #${i} dialog rendered malformed price token "${tok}". Dialog text: ${dialogText.slice(0, 300)}`);
        }
      }
      // Invariant (c) — placeholders in the dialog.
      for (const bad of PLACEHOLDER_TOKENS) {
        if (dialogText.includes(bad)) {
          failures.push(`Card #${i} dialog leaked placeholder "${bad}". Dialog text: ${dialogText.slice(0, 300)}`);
        }
      }

      // Invariant (b): every dialog price token must appear verbatim on
      // the card. Drops dialogs never mint new prices — they surface
      // the same value as the card (typically the premium-price hint).
      // A dialog with zero price tokens is fine (non-premium drop).
      if (dialogTokens.length > 0) {
        const cardSet = new Set(cardTokens);
        const missing = dialogTokens.filter((t) => !cardSet.has(t));
        if (missing.length > 0) {
          failures.push(
            `Card #${i} price drift: dialog shows ${JSON.stringify(missing)} ` +
              `but card shows ${JSON.stringify(cardTokens)}. ` +
              `Card: "${cardText.replace(/\s+/g, " ").slice(0, 200)}" | ` +
              `Dialog: "${dialogText.replace(/\s+/g, " ").slice(0, 200)}"`,
          );
        }
      }

      // Close the dialog before advancing so Radix portals don't stack.
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden", timeout: 3_000 }).catch(() => undefined);
    }

    expect(
      failures,
      `Price parity violations found:\n- ${failures.join("\n- ")}`,
    ).toEqual([]);
  });
});
