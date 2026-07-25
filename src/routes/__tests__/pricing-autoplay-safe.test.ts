import { describe, it, expect } from "vitest";
import Autoplay from "embla-carousel-autoplay";

/**
 * Regression test for the "Cannot read properties of undefined (reading
 * 'internalEngine')" crash on /pricing.
 *
 * Root cause: embla-carousel-autoplay's `.play()` / `.stop()` dereference
 * `this.internalEngine` on the host carousel. If either is called BEFORE
 * Embla has attached the plugin to a carousel instance (e.g. during first
 * render, HMR, or in a `useEffect` that fires before `setApi` has run),
 * the plugin throws synchronously.
 *
 * TiersCarousel guards every autoplay call with two conditions:
 *   1. `api` must be truthy (Embla has emitted the instance via `setApi`).
 *   2. The `.play()` / `.stop()` call is wrapped in try/catch to swallow
 *      the residual throw window between plugin construction and attachment.
 *
 * If either guard is removed, this test fails.
 */
describe("pricing autoplay safe controls", () => {
  it("Autoplay().play() throws before attachment (documents the failure mode)", () => {
    const plugin = Autoplay({ delay: 4500, stopOnInteraction: false });
    expect(() => plugin.play?.()).toThrow();
  });

  it("safePlay/safeStop pattern never throws when api is not yet ready", () => {
    // Mirror the exact guard used in src/routes/pricing.tsx.
    const autoplayRef = { current: Autoplay({ delay: 4500, stopOnInteraction: false }) };
    let api: unknown = undefined;

    const safePlay = () => {
      if (api) {
        try { autoplayRef.current?.play?.(); } catch { /* not attached yet */ }
      }
    };
    const safeStop = () => {
      if (api) {
        try { autoplayRef.current?.stop?.(); } catch { /* not attached yet */ }
      }
    };

    // Before Embla runs `setApi`, both must be no-ops.
    expect(() => safePlay()).not.toThrow();
    expect(() => safeStop()).not.toThrow();

    // Even if `api` is set but the plugin was never attached to a real
    // carousel, calls must still be swallowed by the try/catch.
    api = { selectedScrollSnap: () => 0 };
    expect(() => safePlay()).not.toThrow();
    expect(() => safeStop()).not.toThrow();
  });

  it("safePlay guard skips the plugin call entirely when api is falsy", () => {
    let playCalls = 0;
    const autoplayRef = {
      current: { play: () => { playCalls += 1; }, stop: () => {} },
    };
    let api: unknown = undefined;
    const safePlay = () => {
      if (api) {
        try { autoplayRef.current?.play?.(); } catch { /* noop */ }
      }
    };

    safePlay();
    safePlay();
    expect(playCalls).toBe(0);

    api = {};
    safePlay();
    expect(playCalls).toBe(1);
  });

  it("pricing.tsx source uses the guarded safePlay/safeStop pattern", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(
      path.resolve(__dirname, "..", "pricing.tsx"),
      "utf8",
    );

    // Both helpers must exist.
    expect(source).toMatch(/const\s+safePlay\s*=/);
    expect(source).toMatch(/const\s+safeStop\s*=/);

    // Both must gate on `api` before touching the plugin.
    const safePlayBlock = source.match(/const\s+safePlay\s*=[^;]*;/)?.[0] ?? "";
    const safeStopBlock = source.match(/const\s+safeStop\s*=[^;]*;/)?.[0] ?? "";
    expect(safePlayBlock).toMatch(/if\s*\(\s*api\s*\)/);
    expect(safeStopBlock).toMatch(/if\s*\(\s*api\s*\)/);

    // Both must wrap the plugin call in try/catch to swallow the residual
    // "internalEngine" throw window.
    expect(safePlayBlock).toMatch(/try\s*\{[^}]*play/);
    expect(safeStopBlock).toMatch(/try\s*\{[^}]*stop/);

    // No unguarded autoplay.current.play()/stop() calls anywhere in the file.
    const unguarded = source.match(/autoplay\.current\.(play|stop)\s*\(/g);
    expect(unguarded, "found unguarded autoplay.current.play()/stop() call").toBeNull();
  });
});
