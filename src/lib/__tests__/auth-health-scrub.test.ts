import { afterEach, describe, expect, it, vi } from "vitest";
import { deepScrub, safeText } from "@/lib/auth-health-scrub";

afterEach(() => {
  vi.unstubAllEnvs();
});

function disableExposure() {
  vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "");
}

function enableExposure() {
  vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "true");
}

describe("deepScrub (flag disabled)", () => {
  it("redacts URL-shaped strings at the top level", () => {
    disableExposure();
    expect(deepScrub("visit https://internal.example.com/auth/v1/health now"))
      .toBe("visit [redacted-url] now");
  });

  it("redacts URLs in newly-added / unknown response fields", () => {
    disableExposure();
    const future = {
      ok: false,
      checkedAt: "2026-07-14T00:00:00Z",
      // fields the current typings don't know about:
      diagnostics: {
        upstreamUrl: "https://abc.supabase.co/auth/v1/settings",
        traces: [
          { hop: 1, endpoint: "http://10.0.0.1:8080/rest/v1/" },
          { hop: 2, note: "no url here" },
        ],
      },
      raw: [
        "connect ECONNREFUSED at https://internal/health",
        42,
        null,
        true,
      ],
    };
    const scrubbed = deepScrub(future) as typeof future;
    expect(scrubbed.diagnostics.upstreamUrl).toBe("[redacted-url]");
    expect(scrubbed.diagnostics.traces[0].endpoint).toBe("[redacted-url]");
    expect(scrubbed.diagnostics.traces[1].note).toBe("no url here");
    expect(scrubbed.raw[0]).toBe("connect ECONNREFUSED at [redacted-url]");
    expect(scrubbed.raw[1]).toBe(42);
    expect(scrubbed.raw[2]).toBeNull();
    expect(scrubbed.raw[3]).toBe(true);
  });

  it("redacts multiple URLs in a single string", () => {
    disableExposure();
    expect(
      deepScrub("a https://x.test/a and b http://y.test/b end")
    ).toBe("a [redacted-url] and b [redacted-url] end");
  });

  it("does not mutate the input object", () => {
    disableExposure();
    const input = { note: "see https://leak.test/x" };
    const out = deepScrub(input);
    expect(input.note).toBe("see https://leak.test/x");
    expect(out.note).toBe("see [redacted-url]");
    expect(out).not.toBe(input);
  });

  it("handles null, undefined, numbers, booleans safely", () => {
    disableExposure();
    expect(deepScrub(null)).toBeNull();
    expect(deepScrub(undefined)).toBeUndefined();
    expect(deepScrub(123)).toBe(123);
    expect(deepScrub(false)).toBe(false);
  });

  it("handles deeply nested / mixed structures", () => {
    disableExposure();
    const input = {
      a: [{ b: [{ c: "http://deep.test/x" }] }],
    };
    const out = deepScrub(input);
    expect(out.a[0].b[0].c).toBe("[redacted-url]");
  });
});

describe("deepScrub (flag enabled)", () => {
  it("returns the original reference untouched when exposure is enabled", () => {
    enableExposure();
    const input = {
      upstreamUrl: "https://abc.supabase.co/auth/v1/settings",
      nested: { note: "see http://x.test/y" },
    };
    const out = deepScrub(input);
    expect(out).toBe(input);
    expect(out.upstreamUrl).toBe("https://abc.supabase.co/auth/v1/settings");
    expect(out.nested.note).toBe("see http://x.test/y");
  });

  it("safeText passes URLs through when exposure is enabled", () => {
    enableExposure();
    expect(safeText("https://x.test/y")).toBe("https://x.test/y");
  });
});

describe("safeText (flag disabled)", () => {
  it("redacts URLs and preserves non-URL text", () => {
    disableExposure();
    expect(safeText("call https://x.test/y please")).toBe("call [redacted-url] please");
    expect(safeText("no url here")).toBe("no url here");
  });

  it("passes through null/undefined", () => {
    disableExposure();
    expect(safeText(null)).toBeUndefined();
    expect(safeText(undefined)).toBeUndefined();
  });
});

describe("deepScrub — nested objects, arrays, and mixed text", () => {
  it("strips URLs inside deeply nested object graphs", () => {
    disableExposure();
    const input = {
      level1: {
        level2: {
          level3: {
            level4: {
              endpoint: "visit https://example.com now",
              note: "plain text only",
            },
          },
        },
      },
    };
    const out = deepScrub(input) as typeof input;
    expect(out.level1.level2.level3.level4.endpoint).toBe("visit [redacted-url] now");
    expect(out.level1.level2.level3.level4.note).toBe("plain text only");
  });

  it("strips URLs inside arrays of strings", () => {
    disableExposure();
    const input = [
      "hit https://api.example.com/v1 first",
      "then fallback http://backup.example.net/health",
      "no url here",
    ];
    const out = deepScrub(input);
    expect(out).toEqual([
      "hit [redacted-url] first",
      "then fallback [redacted-url]",
      "no url here",
    ]);
  });

  it("strips URLs inside arrays of objects", () => {
    disableExposure();
    const input = [
      { name: "auth", url: "https://a.example.com/auth" },
      { name: "data", url: "https://b.example.com/rest" },
      { name: "plain", url: "no-url" },
    ];
    const out = deepScrub(input);
    expect(out[0].url).toBe("[redacted-url]");
    expect(out[1].url).toBe("[redacted-url]");
    expect(out[2].url).toBe("no-url");
    expect(out.map((r) => r.name)).toEqual(["auth", "data", "plain"]);
  });

  it("strips URLs inside objects containing arrays containing objects", () => {
    disableExposure();
    const input = {
      probes: [
        { steps: [{ msg: "go to https://one.example.com" }] },
        { steps: [{ msg: "then https://two.example.com and back" }] },
      ],
    };
    const out = deepScrub(input) as typeof input;
    expect(out.probes[0].steps[0].msg).toBe("go to [redacted-url]");
    expect(out.probes[1].steps[0].msg).toBe("then [redacted-url] and back");
  });

  it("handles mixed text with a URL surrounded by punctuation and words", () => {
    disableExposure();
    expect(deepScrub("visit https://example.com now")).toBe("visit [redacted-url] now");
    expect(deepScrub("(see https://example.com/path?q=1)")).toBe("(see [redacted-url])");
    expect(deepScrub("before http://x.test after")).toBe("before [redacted-url] after");
  });

  it("preserves array order, object keys, and non-string primitives while scrubbing", () => {
    disableExposure();
    const input = {
      order: ["a", "b", "c"],
      counts: [1, 2, 3],
      flags: [true, false],
      meta: { url: "https://leak.test/x", retries: 3, ok: false },
      empty: [],
      nothing: null,
    };
    const out = deepScrub(input) as typeof input;
    expect(out.order).toEqual(["a", "b", "c"]);
    expect(out.counts).toEqual([1, 2, 3]);
    expect(out.flags).toEqual([true, false]);
    expect(out.meta.url).toBe("[redacted-url]");
    expect(out.meta.retries).toBe(3);
    expect(out.meta.ok).toBe(false);
    expect(out.empty).toEqual([]);
    expect(out.nothing).toBeNull();
  });
});
