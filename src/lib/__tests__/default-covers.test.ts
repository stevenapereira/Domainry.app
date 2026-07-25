import { describe, it, expect } from "vitest";
import {
  DEFAULT_COVERS,
  pickDefaultCover,
  resolveCover,
  coverAlt,
} from "../default-covers";

// Locked snapshot of slug -> fallback cover assignments. If this test fails,
// the deterministic hash changed and every post relying on a fallback cover
// would silently swap images. Update the snapshot ONLY when that swap is
// intentional (and communicate the change to social platforms whose OG image
// caches will still point at the old file).
const LOCKED: Record<string, string> = {
  "welcome-to-domainry-launch": "/blog-covers/guide-marketplace-strategy.jpg",
  "guide-domain-investing-101": "/blog-covers/guide-marketplace-strategy.jpg",
  "guide-marketplace-strategy": "/blog-covers/guide-marketplace-strategy.jpg",
  "guide-buying-premium-names": "/blog-covers/guide-marketplace-strategy.jpg",
};

describe("pickDefaultCover", () => {
  it("returns a stable cover for a given slug", () => {
    for (const slug of Object.keys(LOCKED)) {
      const a = pickDefaultCover(slug);
      const b = pickDefaultCover(slug);
      expect(a).toBe(b);
      expect(DEFAULT_COVERS).toContain(a);
    }
  });

  it("matches the locked slug-to-cover snapshot", () => {
    // Compute the current mapping and compare so a mismatch prints both sides.
    const actual: Record<string, string> = {};
    for (const slug of Object.keys(LOCKED)) {
      actual[slug] = pickDefaultCover(slug);
    }
    expect(actual).toEqual(LOCKED);
  });

  it("distributes across all default covers for a broad slug sample", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(pickDefaultCover(`sample-slug-${i}`));
    expect(seen.size).toBe(DEFAULT_COVERS.length);
  });
});

describe("resolveCover", () => {
  it("uses the provided cover when present and marks it non-fallback", () => {
    const r = resolveCover("https://cdn.example.com/x.jpg", "any-slug");
    expect(r).toEqual({ src: "https://cdn.example.com/x.jpg", isFallback: false });
  });

  it("falls back deterministically when cover is null, undefined, or empty", () => {
    const slug = "guide-domain-investing-101";
    const expected = pickDefaultCover(slug);
    for (const empty of [null, undefined, "", "   "]) {
      const r = resolveCover(empty as string | null | undefined, slug);
      expect(r.isFallback).toBe(true);
      expect(r.src).toBe(expected);
    }
  });
});

describe("coverAlt", () => {
  it("returns the title verbatim for real covers", () => {
    expect(coverAlt("My Post", false)).toBe("My Post");
  });

  it("returns descriptive alt text for fallback covers", () => {
    expect(coverAlt("My Post", true)).toBe(
      'Art-deco vault illustration — Domainry Journal cover for "My Post"',
    );
  });
});
