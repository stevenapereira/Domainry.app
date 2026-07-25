import { describe, it, expect } from "vitest";
import { formatRentPrice } from "@/lib/format";

/**
 * Rent price token formatter contract:
 *
 *   1. Always emits the canonical "/month" suffix when a value is present.
 *   2. Never emits a foreign currency symbol adjacent to a digit without
 *      being derived from a valid ISO currency code (unknown code → USD).
 *   3. Never emits $NaN, $0k, $undefined, $null, or over-precise amounts.
 *   4. Returns bare "—" (no "/month") when the amount is missing/invalid,
 *      so screen readers don't say "dash per month".
 *   5. Uses a fractional part only when the amount actually has one
 *      (no "$25.00/month" for integer inputs).
 */

// Rejects: $NaN, $NaN.00, $undefined, empty, trailing punctuation, $0k.
// Accepts: canonical Intl.NumberFormat currency shape:
//   $1,234    $1,234.56    €1,234    £1,234.5    ¥123    A$1,234
// followed by exactly "/month".
const RENT_TOKEN =
  /^(?:[A-Z]{0,2}\$|€|£|¥|₹|₽|₩|kr|CHF|Fr|C\$|A\$|HK\$|S\$|NZ\$|R\$|MX\$)\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\/month$/;

const FORBIDDEN = ["$NaN", "$undefined", "$null", "$0k", "$Infinity", "$-Infinity", "undefinedmonth", "NaN/month"];

function assertClean(token: string) {
  for (const bad of FORBIDDEN) {
    expect(token, `token must not contain ${bad}`).not.toContain(bad);
  }
  // No stray placeholders / raw JS values.
  expect(token).not.toMatch(/\bNaN\b/);
  expect(token).not.toMatch(/\bundefined\b/);
  expect(token).not.toMatch(/\bnull\b/);
  expect(token).not.toMatch(/\bInfinity\b/);
  expect(token).not.toMatch(/\[object Object\]/);
  // No double suffixes.
  expect((token.match(/\/month/g) ?? []).length).toBeLessThanOrEqual(1);
  expect(token).not.toMatch(/\/mo\/month/);
  expect(token).not.toMatch(/\/month\/month/);
}

describe("formatRentPrice — canonical /month suffix", () => {
  it("appends '/month' to a whole-dollar USD amount", () => {
    const t = formatRentPrice(25, "USD");
    expect(t).toBe("$25/month");
    expect(t).toMatch(RENT_TOKEN);
    assertClean(t);
  });

  it("appends '/month' to a fractional USD amount and keeps two decimals", () => {
    const t = formatRentPrice(19.5, "USD");
    expect(t).toBe("$19.50/month");
    expect(t).toMatch(RENT_TOKEN);
    assertClean(t);
  });

  it("thousands separators appear before '/month' with no drift", () => {
    const t = formatRentPrice(1234, "USD");
    expect(t).toBe("$1,234/month");
    expect(t).toMatch(RENT_TOKEN);
    assertClean(t);
  });

  it("does not append fractional zeros for integer inputs (no $25.00/month)", () => {
    const t = formatRentPrice(25, "USD");
    expect(t).not.toContain(".00");
    expect(t).toBe("$25/month");
  });

  it("defaults to USD when currency is omitted", () => {
    const t = formatRentPrice(100);
    expect(t).toBe("$100/month");
  });
});

describe("formatRentPrice — currency symbol mapping", () => {
  const cases: Array<{ currency: string; amount: number; expectedSuffix: string; symbolCheck: RegExp }> = [
    { currency: "EUR", amount: 100, expectedSuffix: "/month", symbolCheck: /€/ },
    { currency: "GBP", amount: 100, expectedSuffix: "/month", symbolCheck: /£/ },
    { currency: "JPY", amount: 12000, expectedSuffix: "/month", symbolCheck: /¥/ },
    { currency: "usd", amount: 50, expectedSuffix: "/month", symbolCheck: /\$/ }, // lowercase → USD
    { currency: "eur", amount: 50, expectedSuffix: "/month", symbolCheck: /€/ },
  ];

  for (const c of cases) {
    it(`maps ${c.currency} → correct symbol + /month`, () => {
      const t = formatRentPrice(c.amount, c.currency);
      expect(t.endsWith(c.expectedSuffix), `must end with /month, got: ${t}`).toBe(true);
      expect(t).toMatch(c.symbolCheck);
      expect(t).toMatch(RENT_TOKEN);
      assertClean(t);
    });
  }

  it("USD amount never renders a foreign symbol", () => {
    const t = formatRentPrice(500, "USD");
    expect(t).not.toMatch(/[€£¥₹₽₩¢]/);
    expect(t).toContain("$");
  });

  it("unknown currency code falls back to USD, not a bare number or a leaked code", () => {
    for (const bad of ["XYZ", "ZZZ", "", "US", "USDD", "!!", "123", "u$d"]) {
      const t = formatRentPrice(75, bad);
      // Must still be a well-formed rent token.
      expect(t).toMatch(RENT_TOKEN);
      // Must fall back to USD (dollar sign present, foreign symbols absent).
      expect(t).toContain("$");
      expect(t).not.toMatch(/[€£¥₹₽₩¢]/);
      // The bad code itself must not leak into the output.
      expect(t.toUpperCase()).not.toContain(bad.toUpperCase().replace(/[^A-Z]/g, "") || "ZZZZ");
      assertClean(t);
    }
  });

  it("null currency falls back to USD", () => {
    const t = formatRentPrice(75, null);
    expect(t).toBe("$75/month");
  });

  it("undefined currency falls back to USD", () => {
    const t = formatRentPrice(75, undefined);
    expect(t).toBe("$75/month");
  });
});

describe("formatRentPrice — invalid / missing amounts never emit $NaN or /month", () => {
  const bad: Array<unknown> = [
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];

  for (const value of bad) {
    it(`returns bare "—" for ${String(value)} (no dangling /month)`, () => {
      const t = formatRentPrice(value as number, "USD");
      expect(t).toBe("—");
      expect(t).not.toContain("/month");
      assertClean(t);
    });
  }

  it("string-typed amounts do not produce $NaN or malformed strings", () => {
    // formatPrice coerces via Number(). Numeric strings are accepted;
    // non-numeric strings must fall back to "—" without appending /month.
    for (const s of ["", "abc", "12.3.4", "$25", "twenty"]) {
      const t = formatRentPrice(s as unknown as number, "USD");
      expect(t).toBe("—");
      expect(t).not.toContain("/month");
      assertClean(t);
    }
    const numeric = formatRentPrice("42" as unknown as number, "USD");
    expect(numeric).toBe("$42/month");
    assertClean(numeric);
  });

  it("zero renders as an amount + /month (0 is a valid rent value)", () => {
    const t = formatRentPrice(0, "USD");
    expect(t).toBe("$0/month");
    assertClean(t);
  });
});

describe("formatRentPrice — property sweep across 0…1,000,000", () => {
  it("never emits forbidden tokens across a broad numeric range", () => {
    const samples = [0, 1, 5, 9, 10, 25, 99, 100, 149, 500, 999, 1000, 1234, 9999, 12500, 25000, 100000, 999999, 1000000];
    for (const n of samples) {
      const t = formatRentPrice(n, "USD");
      expect(t.endsWith("/month"), `must end with /month for ${n}: ${t}`).toBe(true);
      expect(t.startsWith("$"), `must be USD symbol for ${n}: ${t}`).toBe(true);
      expect(t).toMatch(RENT_TOKEN);
      assertClean(t);
    }
  });

  it("negative amounts are formatted as valid rent tokens (no leaked NaN)", () => {
    // formatPrice does not clamp negatives — it just formats them. Ensure
    // the output remains a well-formed token and never leaks $NaN.
    for (const n of [-1, -25, -1234.5]) {
      const t = formatRentPrice(n, "USD");
      expect(t.endsWith("/month")).toBe(true);
      assertClean(t);
    }
  });
});
