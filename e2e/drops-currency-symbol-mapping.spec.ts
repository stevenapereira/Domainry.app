/**
 * End-to-end assertion: /drops price tokens use the correct currency
 * symbol per source→display mapping, and converted values carry no
 * fractional digits.
 *
 * Domainry's drops pipeline normalises every source price to USD
 * (see `premium_price_usd` and `fmtMoney` in src/routes/drops.tsx —
 * both hard-code USD). The display grammar for money on /drops is
 * therefore:
 *
 *   n < 1_000        → "$" + integer                   e.g. "$500"
 *   1_000 ≤ n < 10k  → "$" + one-decimal + "k"         e.g. "$1.5k"
 *   n ≥ 10_000       → "$" + integer + "k"             e.g. "$25k"   ← no fractional digit
 *
 * A price token that renders with a non-USD symbol (€, £, ¥, ₹, ₽,
 * ₩, ¢, kr, CHF, C$, A$, HK$, S$, R$, etc.) means the source
 * currency wasn't converted before display. A "$" token with a
 * fractional digit at ≥10k (e.g. "$12.5k") means fmtMoney's
 * ≥10_000 → toFixed(0) rule was violated. A "$" token with two or
 * more decimals ("$1.55k") means the k-suffix converter drifted.
 *
 * We assert this against the real /drops render — no fixture
 * injection, so the check runs against whatever data prod actually
 * ships.
 */
import { test, expect } from "@playwright/test";

// Non-USD currency symbols / prefixes that MUST NOT appear as a
// currency marker on /drops. We match them only when they sit
// adjacent to a digit so we don't false-positive on prose (e.g. the
// word "euro" in a body paragraph, or a "£" in unrelated copy).
const NON_USD_CURRENCY_ADJACENT_TO_NUMBER = new RegExp(
  // Symbol / prefix + optional space + digit
  String.raw`(?:€|£|¥|₹|₽|₩|¢|kr|CHF|C\$|A\$|HK\$|S\$|NZ\$|R\$|MX\$)\s*\d`,
  "i",
);

// A USD token that violates fmtMoney's grammar. fmtMoney:
//   n>=1000 ? $<n/1000>.toFixed(n>=10000?0:1)+k : $<n>
// Valid: $500  $1.5k  $25k     Invalid: $12.5k  $1.55k  $NaN  $0k
const USD_TOKEN = /\$\S+/g;
const VALID_USD = /^\$(?:\d+|\d+\.\dk|\d+k)$/;

// After the above shape-check, enforce the "no fractional digit at
// ≥10k" rule explicitly: any "$X.Yk" with X≥10 is a violation.
const USD_KSUFFIX_WITH_DECIMAL = /^\$(\d+)\.\dk$/;

test.describe("/drops currency/unit mapping", () => {
  test("Price tokens are USD-only, and converted k-suffix values carry no fractional digit at ≥10k", async ({
    page,
  }) => {
    await page.goto("/drops", { waitUntil: "domcontentloaded" });

    // Wait for the drops heading, then a beat for cards to render.
    await expect(
      page.getByRole("heading", { name: /drops?/i }).first(),
    ).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(750);

    // Scope the check to the cards grid so header/footer copy can't
    // false-positive. Prefer the semantic list; fall back to <main>.
    const grid = page.getByRole("list").first();
    const scope = (await grid.count().catch(() => 0)) > 0 ? grid : page.locator("main");

    const scopeText = ((await scope.innerText().catch(() => "")) ?? "").trim();
    test.skip(
      scopeText.length === 0,
      "/drops rendered no card content — nothing to assert against.",
    );

    // (1) No non-USD currency marker sitting next to a number.
    const nonUsdHit = scopeText.match(NON_USD_CURRENCY_ADJACENT_TO_NUMBER);
    expect(
      nonUsdHit,
      `Found non-USD currency marker adjacent to a number on /drops: "${nonUsdHit?.[0]}". ` +
        `The source currency/unit mapping should normalise to USD before display.`,
    ).toBeNull();

    // (2) Every "$…" token in the grid must match fmtMoney grammar.
    const tokens = scopeText.match(USD_TOKEN) ?? [];
    for (const raw of tokens) {
      // Strip trailing punctuation adjacent copy may introduce.
      const tok = raw.replace(/[.,;:!?)\]/]+$/, "");
      // Ignore pure "$" or "$-" — they aren't price tokens.
      if (tok === "$" || tok === "$-") continue;

      expect(
        VALID_USD.test(tok),
        `USD token "${tok}" on /drops does not match fmtMoney grammar ($500 / $1.5k / $25k). ` +
          `A malformed token indicates the source→display currency/unit mapping produced ` +
          `an unconverted or fractional-in-the-wrong-bucket value.`,
      ).toBeTruthy();

      // (3) Converted k-suffix tokens at ≥10k must carry NO fractional
      // digit — fmtMoney switches to toFixed(0) at that threshold.
      const kMatch = tok.match(USD_KSUFFIX_WITH_DECIMAL);
      if (kMatch) {
        const majorK = Number(kMatch[1]);
        expect(
          majorK < 10,
          `Converted price token "${tok}" carries a fractional digit at ≥$10k. ` +
            `fmtMoney rounds to whole "k" at that threshold — a fractional digit ` +
            `means the currency/unit converter emitted extra precision.`,
        ).toBeTruthy();
      }
    }
  });
});
