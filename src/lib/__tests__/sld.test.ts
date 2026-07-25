import { describe, expect, it } from "vitest";
import { codePointLength, decodeDomain, decodeLabel, normalizeDomain, sldFromDomain, sldLength } from "../sld";

describe("sldFromDomain", () => {
  describe("common single-label TLDs", () => {
    it("extracts SLD from .com", () => {
      expect(sldFromDomain("example.com")).toBe("example");
      expect(sldLength("example.com")).toBe(7);
    });
    it("extracts SLD from .io / .ai / .co", () => {
      expect(sldFromDomain("kicksweekly.io")).toBe("kicksweekly");
      expect(sldFromDomain("stonecoldrock.ai")).toBe("stonecoldrock");
      expect(sldFromDomain("marcellosingh.co")).toBe("marcellosingh");
    });
    it("honours explicit tld hint", () => {
      expect(sldFromDomain("Example.COM", "com")).toBe("example");
      expect(sldFromDomain("example.com", ".com")).toBe("example");
    });
  });

  describe("multi-label public suffixes", () => {
    it("strips co.uk / com.au / co.nz", () => {
      expect(sldFromDomain("bbc.co.uk")).toBe("bbc");
      expect(sldLength("bbc.co.uk")).toBe(3);
      expect(sldFromDomain("qantas.com.au")).toBe("qantas");
      expect(sldFromDomain("trademe.co.nz")).toBe("trademe");
    });
    it("respects an explicit multi-label tld", () => {
      expect(sldFromDomain("shop.example.co.uk", "co.uk")).toBe("example");
      expect(sldLength("shop.example.co.uk", "co.uk")).toBe(7);
    });
    it("takes the immediate left label with subdomains", () => {
      expect(sldFromDomain("www.example.com")).toBe("example");
      expect(sldFromDomain("mail.foo.bar.co.uk")).toBe("bar");
    });
  });

  describe("case / whitespace / punctuation normalization", () => {
    it("lowercases and trims", () => {
      expect(sldFromDomain("  Example.COM  ")).toBe("example");
    });
    it("strips leading/trailing dots", () => {
      expect(sldFromDomain(".example.com.")).toBe("example");
    });
    it("preserves hyphens inside the SLD", () => {
      expect(sldFromDomain("willis-tools.com")).toBe("willis-tools");
      expect(sldLength("willis-tools.com")).toBe(12);
    });
    it("preserves digits", () => {
      expect(sldFromDomain("web3.io")).toBe("web3");
      expect(sldLength("web3.io")).toBe(4);
    });
  });

  describe("edge inputs", () => {
    it("returns empty string for null / undefined / blank", () => {
      expect(sldFromDomain(null)).toBe("");
      expect(sldFromDomain(undefined)).toBe("");
      expect(sldFromDomain("")).toBe("");
      expect(sldFromDomain("   ")).toBe("");
      expect(sldLength(null)).toBe(0);
    });
    it("returns empty for dotless input", () => {
      expect(sldFromDomain("localhost")).toBe("");
      expect(sldLength("localhost")).toBe(0);
    });
    it("handles TLD-only inputs safely", () => {
      expect(sldFromDomain(".com")).toBe("");
      expect(sldFromDomain("com")).toBe("");
    });
    it("does not miscount when explicit tld does not match", () => {
      // Explicit hint that isn't a suffix falls through to auto-detection.
      expect(sldFromDomain("example.com", "io")).toBe("example");
    });
    it("handles very long SLDs", () => {
      const long = "a".repeat(63);
      expect(sldFromDomain(`${long}.com`)).toBe(long);
      expect(sldLength(`${long}.com`)).toBe(63);
    });
  });
});

describe("normalizeDomain", () => {
  it("trims, lowercases, and strips surrounding dots", () => {
    expect(normalizeDomain("  .Example.COM.  ")).toBe("example.com");
  });
  it("returns empty for nullish", () => {
    expect(normalizeDomain(null)).toBe("");
    expect(normalizeDomain(undefined)).toBe("");
  });
});

describe("IDN / punycode handling", () => {
  it("decodes an ACE label to Unicode", () => {
    expect(decodeLabel("xn--mnchen-3ya")).toBe("münchen");
    expect(decodeLabel("XN--MNCHEN-3YA")).toBe("münchen");
  });
  it("leaves plain ASCII labels alone", () => {
    expect(decodeLabel("example")).toBe("example");
  });
  it("decodes an entire ACE domain", () => {
    expect(decodeDomain("xn--mnchen-3ya.de")).toBe("münchen.de");
    expect(decodeDomain("xn--80akhbyknj4f.xn--p1ai")).toBe("испытание.рф");
  });

  it("counts SLD in Unicode code points, not UTF-16 units", () => {
    // München = 7 code points (7 letters).
    expect(sldFromDomain("xn--mnchen-3ya.de")).toBe("münchen");
    expect(sldLength("xn--mnchen-3ya.de")).toBe(7);
    expect(sldLength("münchen.de")).toBe(7);
  });

  it("does not count the punycode ACE length", () => {
    // ACE form is 14 chars; the Unicode SLD is 7 — must NOT report 14.
    expect(sldLength("xn--mnchen-3ya.de")).not.toBe(14);
  });

  it("counts emoji SLDs by code points", () => {
    // "☕.ws" — a single-code-point SLD (in ACE it's `xn--53h`).
    expect(sldFromDomain("☕.ws")).toBe("☕");
    expect(sldLength("☕.ws")).toBe(1);
    expect(sldLength("xn--53h.ws")).toBe(1);
  });

  it("handles Unicode TLDs (e.g. .рф)", () => {
    expect(sldFromDomain("испытание.рф")).toBe("испытание");
    expect(sldLength("испытание.рф")).toBe(9);
    // Same domain, ACE form.
    expect(sldFromDomain("xn--80akhbyknj4f.xn--p1ai")).toBe("испытание");
    expect(sldLength("xn--80akhbyknj4f.xn--p1ai")).toBe(9);
  });

  it("respects an explicit ACE tld hint against a Unicode domain", () => {
    expect(sldFromDomain("münchen.de", "de")).toBe("münchen");
    expect(sldFromDomain("münchen.рф", "xn--p1ai")).toBe("münchen");
    expect(sldFromDomain("xn--mnchen-3ya.рф", "рф")).toBe("münchen");
  });

  it("sorts IDNs by Unicode length, not ACE length", () => {
    const domains = ["xn--mnchen-3ya.de", "a.de", "abcdefghij.de"];
    const sorted = [...domains].sort((x, y) => sldLength(x) - sldLength(y));
    // Unicode lengths: 1 ("a"), 7 ("münchen"), 10 ("abcdefghij").
    expect(sorted).toEqual(["a.de", "xn--mnchen-3ya.de", "abcdefghij.de"]);
  });

  it("codePointLength counts astral characters as 1", () => {
    expect(codePointLength("a")).toBe(1);
    expect(codePointLength("☕")).toBe(1);
    expect(codePointLength("𝟘𝟙")).toBe(2); // two astral digits, 4 UTF-16 units
  });

  it("malformed ACE input falls back gracefully", () => {
    // Not a valid punycode payload — should not throw, returns raw label.
    const out = sldFromDomain("xn--!!!.de");
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});
