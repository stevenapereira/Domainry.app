/** @vitest-environment jsdom */
/**
 * Performance benchmark for scrubbing + metrics overhead. Measures wall
 * time for representative workloads and asserts loose ceilings so a
 * regression (accidental O(n^2), a sync fs call, an unbounded allocation)
 * fails the suite instead of silently degrading UI responsiveness.
 *
 * The ceilings are intentionally generous (CI shared runners are noisy)
 * but tight enough to catch order-of-magnitude regressions. The metrics
 * we care about are printed via console.info for humans.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { deepScrub, safeText } from "@/lib/auth-health-scrub";
import {
  recordScrub,
  resetScrubInstrumentation,
  subscribeScrub,
  getScrubEvents,
  getScrubCounters,
} from "@/lib/auth-health-scrub-metrics";

type Sample = { label: string; ops: number; ms: number; opsPerMs: number };

function bench(
  label: string,
  ops: number,
  fn: () => void,
  onAfterWarmup?: () => void,
): Sample {
  // warm-up (JIT + allocator) — side effects are cleared via onAfterWarmup
  // so counter-based assertions can measure only the timed loop.
  for (let i = 0; i < Math.min(50, ops); i++) fn();
  onAfterWarmup?.();
  const t0 = performance.now();
  for (let i = 0; i < ops; i++) fn();
  const ms = performance.now() - t0;
  const sample = { label, ops, ms, opsPerMs: ops / Math.max(ms, 0.001) };
  // eslint-disable-next-line no-console
  console.info(
    `[bench] ${label}: ${ops} ops in ${ms.toFixed(2)}ms  (${sample.opsPerMs.toFixed(1)} ops/ms)`,
  );
  return sample;
}

const SHORT_CLEAN = "sign-in service is healthy";
const SHORT_DIRTY = "call failed at https://api.example.com/auth/v1/health please retry";
const LONG_CLEAN = "lorem ipsum ".repeat(400); // ~4.8 KB, no URLs
const LONG_DIRTY =
  "prefix " +
  Array.from({ length: 40 }, (_, i) => `see https://host-${i}.example.com/path/${i}`).join(" | ") +
  " suffix";

function buildDeepPayload(): unknown {
  // 8 probes × nested endpoint objects × mixed URL + clean text.
  return {
    generatedAt: Date.now(),
    version: "1.2.3",
    probes: Array.from({ length: 8 }, (_, p) => ({
      id: `probe-${p}`,
      ok: p % 3 !== 0,
      latencyMs: 12 + p,
      note: p % 2 === 0 ? SHORT_CLEAN : SHORT_DIRTY,
      endpoints: Array.from({ length: 6 }, (_, e) => ({
        name: `ep-${e}`,
        target: `https://svc-${p}-${e}.internal.example.com/v1/status?trace=abc`,
        history: Array.from({ length: 5 }, (_, h) => ({
          ts: h,
          message: h % 2 === 0 ? "ok" : `retry at https://retry-${h}.example.com/x`,
        })),
      })),
    })),
  };
}

describe("auth-health scrub + metrics performance", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "false");
    resetScrubInstrumentation();
  });

  it("safeText: short clean strings are near-free", () => {
    const s = bench("safeText/short-clean", 20_000, () => {
      safeText(SHORT_CLEAN);
    });
    expect(s.ms).toBeLessThan(500);
  });

  it("safeText: short dirty strings scrub cheaply", () => {
    const s = bench("safeText/short-dirty", 20_000, () => {
      safeText(SHORT_DIRTY);
    });
    expect(s.ms).toBeLessThan(750);
  });

  it("safeText: long clean strings scan without allocation blowup", () => {
    const s = bench("safeText/long-clean", 2_000, () => {
      safeText(LONG_CLEAN);
    });
    expect(s.ms).toBeLessThan(750);
  });

  it("safeText: long dirty strings scrub many matches", () => {
    const s = bench("safeText/long-dirty", 2_000, () => {
      safeText(LONG_DIRTY);
    });
    expect(s.ms).toBeLessThan(1_000);
  });

  it("deepScrub: nested probe payload representative of a health tick", () => {
    const payload = buildDeepPayload();
    const s = bench("deepScrub/probe-payload", 1_000, () => {
      deepScrub(payload);
    });
    expect(s.ms).toBeLessThan(2_000);
  });

  it("recordScrub: high event rate with no subscribers respects ring buffer", () => {
    const N = 20_000;
    const s = bench(
      "recordScrub/no-subs",
      N,
      () => {
        recordScrub("safeText", 1, 32);
      },
      () => resetScrubInstrumentation(),
    );
    expect(s.ms).toBeLessThan(1_000);
    expect(getScrubEvents().length).toBeLessThanOrEqual(200);
    expect(getScrubCounters().safeText).toBe(N);
  });

  it("recordScrub: fan-out to many subscribers stays linear", () => {
    const subs = 16;
    let received = 0;
    const unsubs = Array.from({ length: subs }, () =>
      subscribeScrub(() => {
        received++;
      }),
    );
    const N = 5_000;
    const s = bench(
      `recordScrub/${subs}-subs`,
      N,
      () => {
        recordScrub("deepScrub", 1, 40);
      },
      () => {
        received = 0;
      },
    );
    unsubs.forEach((u) => u());
    expect(s.ms).toBeLessThan(1_500);
    expect(received).toBe(N * subs);
  });

  it("integrated: sustained UI-update loop (deepScrub + safeText + metrics)", () => {
    const payload = buildDeepPayload();
    let sink = 0;
    const unsub = subscribeScrub(() => {
      sink++;
    });
    const N = 500; // simulates 500 consecutive render ticks
    const s = bench("integrated/render-tick", N, () => {
      const scrubbed = deepScrub(payload) as { probes: Array<{ note?: string }> };
      for (const p of scrubbed.probes) safeText(p.note);
    });
    unsub();
    expect(s.ms).toBeLessThan(3_000);
    // Per-tick budget well under one animation frame (~16ms) on any
    // reasonable runner. 32ms leaves headroom for shared CI hosts.
    expect(s.ms / N).toBeLessThan(32);
    expect(sink).toBeGreaterThan(0);
  });
});
