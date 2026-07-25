import { describe, expect, it } from "vitest";
import { formatPrice } from "../format";
import { formatFeedDate, formatFeedTimestamp } from "../format-date";

// The user asked for tests on formatPrice + "formatDateTime". This project's
// datetime formatters live in src/lib/format-date.ts (formatFeedDate /
// formatFeedTimestamp); we cover both. The goal is to guarantee neither
// helper ever leaks "NaN", "Invalid Date", or throws for corrupted input.

describe("formatPrice — safe fallback for invalid input", () => {
  const EM_DASH = "—";

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("returns em-dash for %s", (_label, value) => {
    expect(formatPrice(value as number | null | undefined)).toBe(EM_DASH);
  });

  it("never renders the literal 'NaN'", () => {
    for (const v of [Number.NaN, Number("not a number"), undefined, null]) {
      expect(formatPrice(v as number | null | undefined)).not.toMatch(/NaN/i);
    }
  });

  it.each<[unknown, string]>([
    ["", "empty currency"],
    ["US", "too short"],
    ["USDD", "too long"],
    ["12$", "non-letters"],
    [123, "numeric currency"],
    [null, "null currency"],
  ])("falls back to USD when currency is invalid (%s)", (bad, _label) => {
    const out = formatPrice(10, bad as unknown as string);
    expect(out).toContain("$");
    expect(out).not.toMatch(/NaN|Invalid/i);
  });


  it("formats valid integer and fractional amounts", () => {
    expect(formatPrice(1000)).toBe("$1,000");
    expect(formatPrice(19.99)).toBe("$19.99");
  });

  it("does not throw for any of a set of hostile inputs", () => {
    const inputs: unknown[] = [
      {}, [], "abc", () => 1, new Date("invalid"), true, false,
    ];

    for (const v of inputs) {
      expect(() => formatPrice(v as never)).not.toThrow();
      const out = formatPrice(v as never);
      expect(typeof out).toBe("string");
      expect(out).not.toMatch(/NaN/i);
    }
  });
});

describe("formatFeedDate / formatFeedTimestamp — safe fallback for invalid input", () => {
  it.each([null, undefined, "", "not-a-date", "2026-13-40", NaN as unknown as string])(
    "returns null for invalid input %p",
    (v) => {
      expect(formatFeedDate(v as string | null | undefined)).toBeNull();
      expect(formatFeedTimestamp(v as string | null | undefined)).toBeNull();
    },
  );

  it("returns null for an invalid Date object", () => {
    const bad = new Date("nope");
    expect(formatFeedDate(bad)).toBeNull();
    expect(formatFeedTimestamp(bad)).toBeNull();
  });

  it("never returns a string containing 'NaN' or 'Invalid'", () => {
    const candidates = [null, undefined, "", "garbage", new Date("x")];
    for (const v of candidates) {
      const a = formatFeedDate(v as never);
      const b = formatFeedTimestamp(v as never);
      for (const out of [a, b]) {
        if (out !== null) {
          expect(out).not.toMatch(/NaN|Invalid/i);
        }
      }
    }
  });

  it("formats valid ISO strings and Date objects to non-empty strings", () => {
    const iso = "2026-07-17T12:34:56.000Z";
    const a = formatFeedDate(iso);
    const b = formatFeedTimestamp(iso);
    const c = formatFeedDate(new Date(iso));
    for (const out of [a, b, c]) {
      expect(out).toBeTruthy();
      expect(out!).not.toMatch(/NaN|Invalid/i);
    }
  });
});
