/**
 * Unit tests: the valuation formatter (fmtMoney / fmtMoneyOrNull) MUST
 * always match fmtMoney grammar and NEVER emit "$NaN", "$0k",
 * "$undefined", "$Infinity", or any malformed price string.
 *
 * These tests guard the invariants that the /drops and /admin/drops
 * renderers depend on — a regression here breaks card layouts,
 * sort-by-price, and price-parity assertions across the e2e suite.
 */
import { describe, it, expect } from "vitest";
import {
  fmtMoney,
  fmtMoneyOrNull,
  VALID_MONEY,
} from "@/lib/valuation-format";

// Every token the formatter must NEVER produce.
const FORBIDDEN_OUTPUTS = [
  "$NaN",
  "$nan",
  "$0k",
  "$-0",
  "$-0k",
  "$undefined",
  "$null",
  "$Infinity",
  "$-Infinity",
  "$",
  "",
  "$k",
  "$.k",
  "$0.0k",
  "$00",
];

// A malformed-output detector — matches the shapes a broken
// implementation typically produces so regressions fail loudly with a
// human-readable reason instead of a generic assertion miss.
const MALFORMED_PATTERNS: Array<[RegExp, string]> = [
  [/NaN/i, "contains NaN"],
  [/undefined/i, "contains 'undefined'"],
  [/null/i, "contains 'null'"],
  [/Infinity/i, "contains 'Infinity'"],
  [/^\$-/, "leading minus sign"],
  [/^\$0k$/, '"$0k" (sub-1000 must use plain "$<n>" form)'],
  [/^\$\.\d/, 'leading "$."  (missing integer)'],
  [/^\$\d+\.\d{2,}k$/, "too many decimals in k-suffix"],
  [/^\$\d+\.\d+$/, "decimal without k suffix"],
  [/k.+$/i, "suffix after 'k'"],
  [/\s/, "whitespace inside token"],
];

function assertWellFormed(out: string, ctx: string) {
  for (const bad of FORBIDDEN_OUTPUTS) {
    expect(out, `${ctx} — matched forbidden literal "${bad}"`).not.toBe(bad);
  }
  for (const [re, why] of MALFORMED_PATTERNS) {
    expect(re.test(out), `${ctx} — ${why} (got "${out}")`).toBe(false);
  }
  expect(
    VALID_MONEY.test(out),
    `${ctx} — output "${out}" does not match fmtMoney grammar (${VALID_MONEY})`,
  ).toBe(true);
}

describe("fmtMoney — canonical grammar", () => {
  it.each([
    [0, "$0"],
    [1, "$1"],
    [9, "$9"],
    [10, "$10"],
    [99, "$99"],
    [100, "$100"],
    [500, "$500"],
    [999, "$999"],
    [1000, "$1.0k"],
    [1500, "$1.5k"],
    [2500, "$2.5k"],
    [9000, "$9.0k"],
    [9999, "$10.0k"], // toFixed(1) at n<10000 → rounds up
    [10000, "$10k"], // grammar switches to toFixed(0) here
    [12345, "$12k"],
    [25000, "$25k"],
    [999999, "$1000k"],
    [1_000_000, "$1000k"],
  ])("fmtMoney(%i) === %s", (input, expected) => {
    const out = fmtMoney(input);
    expect(out).toBe(expected);
    assertWellFormed(out, `fmtMoney(${input})`);
  });
});

describe("fmtMoney — never emits $NaN / $0k / malformed strings", () => {
  it.each<[unknown, string]>([
    [NaN, "NaN"],
    [Infinity, "Infinity"],
    [-Infinity, "-Infinity"],
    [-1, "-1"],
    [-999, "-999"],
    [-10000, "-10000"],
    // Non-number inputs — the strict signature forbids these at the
    // type level, but production code has historically coerced. We
    // guard defensively so a runtime slip returns "$0", never garbage.
    [undefined as unknown as number, "undefined"],
    [null as unknown as number, "null"],
    ["500" as unknown as number, '"500"'],
    [{} as unknown as number, "{}"],
  ])("fmtMoney(%p) is well-formed and safe", (input, label) => {
    const out = fmtMoney(input as number);
    assertWellFormed(out, `fmtMoney(${label})`);
    // Non-finite/negative/non-numeric inputs must collapse to the safe
    // neutral value — never leak NaN/undefined into the DOM.
    expect(out).toBe("$0");
  });

  it("returns a string for a broad numeric sweep (0..1_000_000, prime-ish step)", () => {
    // 4813 is coprime with 10^k for the relevant range — samples enough
    // fractional edges to catch off-by-one toFixed drift.
    for (let n = 0; n <= 1_000_000; n += 4813) {
      const out = fmtMoney(n);
      assertWellFormed(out, `fmtMoney(${n})`);
    }
  });

  it("boundary values around the 1k and 10k switches stay well-formed", () => {
    for (const n of [
      999, 999.4, 999.9, 1000, 1000.1, 1001,
      9999, 9999.4, 9999.5, 9999.9, 10000, 10000.1, 10001,
    ]) {
      const out = fmtMoney(n);
      assertWellFormed(out, `fmtMoney(${n})`);
    }
  });
});

describe("fmtMoneyOrNull — nullable variant", () => {
  it("returns null for null / undefined / non-finite / negative", () => {
    for (const input of [
      null,
      undefined,
      NaN,
      Infinity,
      -Infinity,
      -1,
      -1000,
      "foo" as unknown as number,
      {} as unknown as number,
    ] as Array<number | null | undefined>) {
      expect(
        fmtMoneyOrNull(input),
        `fmtMoneyOrNull(${String(input)}) must be null`,
      ).toBeNull();
    }
  });

  it("delegates to fmtMoney for finite non-negative numbers", () => {
    for (const n of [0, 1, 500, 1000, 1500, 9999, 10000, 25000, 999999]) {
      const out = fmtMoneyOrNull(n)!;
      expect(out).toBe(fmtMoney(n));
      assertWellFormed(out, `fmtMoneyOrNull(${n})`);
    }
  });
});
