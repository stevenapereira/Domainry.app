/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  recordScrub,
  getScrubEvents,
  getScrubCounters,
  resetScrubInstrumentation,
  subscribeScrub,
  type ScrubEvent,
} from "@/lib/auth-health-scrub-metrics";

const MAX_EVENTS = 200;
const VALID_SOURCES = new Set(["deepScrub", "safeText", "renderGuard"]);

function isWellFormed(e: ScrubEvent): boolean {
  return (
    typeof e.ts === "number" &&
    Number.isFinite(e.ts) &&
    typeof e.matches === "number" &&
    e.matches > 0 &&
    typeof e.redactedChars === "number" &&
    e.redactedChars >= 0 &&
    VALID_SOURCES.has(e.source) &&
    (e.path === undefined || typeof e.path === "string")
  );
}

describe("scrub-metrics ring buffer under burst + concurrent subscribers", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "false");
    resetScrubInstrumentation();
  });

  it("bounds the buffer at MAX_EVENTS during a large burst and keeps the newest window", () => {
    const N = 5_000;
    for (let i = 0; i < N; i++) {
      recordScrub("safeText", 1, 10, `burst[${i}]`);
    }
    const events = getScrubEvents();
    expect(events.length).toBe(MAX_EVENTS);
    // All events well-formed and originate from the tail of the burst.
    expect(events.every(isWellFormed)).toBe(true);
    const first = events[0].path!;
    const last = events[events.length - 1].path!;
    // Newest window: last event must be the very last push.
    expect(last).toBe(`burst[${N - 1}]`);
    // First surviving event should be N - MAX_EVENTS.
    expect(first).toBe(`burst[${N - MAX_EVENTS}]`);
    // Counters aggregate the full burst, not just the retained window.
    expect(getScrubCounters().safeText).toBe(N);
  });

  it("subscribers receive every event in push order with no gaps or duplicates", () => {
    const N = 1_000;
    const seen: ScrubEvent[] = [];
    const unsub = subscribeScrub((e) => seen.push(e));
    for (let i = 0; i < N; i++) {
      recordScrub("deepScrub", 1, 5, `n-${i}`);
    }
    unsub();
    expect(seen.length).toBe(N);
    for (let i = 0; i < N; i++) {
      expect(seen[i].path).toBe(`n-${i}`);
      expect(isWellFormed(seen[i])).toBe(true);
    }
    // Monotonic non-decreasing timestamps.
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i].ts).toBeGreaterThanOrEqual(seen[i - 1].ts);
    }
  });

  it("multiple concurrent subscribers all observe the same event stream in the same order", () => {
    const SUBS = 8;
    const N = 500;
    const streams: ScrubEvent[][] = Array.from({ length: SUBS }, () => []);
    const unsubs = streams.map((s) => subscribeScrub((e) => s.push(e)));
    for (let i = 0; i < N; i++) {
      recordScrub("renderGuard", (i % 3) + 1, ((i % 3) + 1) * 8, `evt-${i}`);
    }
    unsubs.forEach((u) => u());

    // Reference stream is the first subscriber.
    const ref = streams[0];
    expect(ref.length).toBe(N);
    for (const s of streams) {
      expect(s.length).toBe(N);
      // Every event delivered to every subscriber must be identical (same
      // object reference — the store fans out one event, not copies).
      for (let i = 0; i < N; i++) {
        expect(s[i]).toBe(ref[i]);
        expect(isWellFormed(s[i])).toBe(true);
        expect(s[i].path).toBe(`evt-${i}`);
      }
    }
  });

  it("late-subscribing after a burst yields no stale events", () => {
    for (let i = 0; i < 300; i++) recordScrub("safeText", 1, 4, `pre-${i}`);
    const late: ScrubEvent[] = [];
    const unsub = subscribeScrub((e) => late.push(e));
    // No delivery for events that happened before subscription.
    expect(late.length).toBe(0);
    recordScrub("safeText", 1, 4, "post-1");
    recordScrub("safeText", 2, 8, "post-2");
    unsub();
    expect(late.map((e) => e.path)).toEqual(["post-1", "post-2"]);
  });

  it("unsubscribed listeners receive no further events even during a subsequent burst", () => {
    const a: ScrubEvent[] = [];
    const b: ScrubEvent[] = [];
    const unsubA = subscribeScrub((e) => a.push(e));
    const unsubB = subscribeScrub((e) => b.push(e));
    recordScrub("safeText", 1, 3, "before");
    unsubA();
    for (let i = 0; i < 250; i++) recordScrub("safeText", 1, 3, `after-${i}`);
    unsubB();
    expect(a.length).toBe(1);
    expect(a[0].path).toBe("before");
    expect(b.length).toBe(251);
  });

  it("a throwing subscriber does not block delivery to other subscribers or corrupt the buffer", () => {
    const good: ScrubEvent[] = [];
    const unsubBad = subscribeScrub(() => {
      throw new Error("boom");
    });
    const unsubGood = subscribeScrub((e) => good.push(e));
    for (let i = 0; i < 50; i++) recordScrub("deepScrub", 1, 2, `x-${i}`);
    unsubBad();
    unsubGood();
    expect(good.length).toBe(50);
    expect(good.every(isWellFormed)).toBe(true);
    // Buffer remains intact and bounded.
    const buf = getScrubEvents();
    expect(buf.length).toBe(50);
    expect(buf.every(isWellFormed)).toBe(true);
    expect(buf[buf.length - 1].path).toBe("x-49");
  });

  it("getScrubEvents returns a snapshot copy; mutating it does not affect subsequent reads", () => {
    for (let i = 0; i < 10; i++) recordScrub("safeText", 1, 1, `s-${i}`);
    const snap = getScrubEvents() as ScrubEvent[];
    expect(snap.length).toBe(10);
    // Mutate the returned array.
    snap.length = 0;
    snap.push({ ts: 0, source: "safeText", matches: 999, redactedChars: 999, path: "tamper" });
    const fresh = getScrubEvents();
    expect(fresh.length).toBe(10);
    expect(fresh[0].path).toBe("s-0");
    expect(fresh.some((e) => e.path === "tamper")).toBe(false);
  });

  it("during interleaved bursts + subscribe/unsubscribe churn, no listener sees a partial or malformed event", () => {
    const streams: ScrubEvent[][] = [];
    const unsubs: Array<() => void> = [];

    const openSub = () => {
      const s: ScrubEvent[] = [];
      streams.push(s);
      unsubs.push(subscribeScrub((e) => s.push(e)));
    };
    const closeOne = () => {
      const u = unsubs.shift();
      if (u) u();
    };

    // Interleave 3 openings and pushes.
    openSub();
    for (let i = 0; i < 100; i++) recordScrub("safeText", 1, 2, `a-${i}`);
    openSub();
    for (let i = 0; i < 100; i++) recordScrub("deepScrub", 2, 4, `b-${i}`);
    openSub();
    for (let i = 0; i < 100; i++) recordScrub("renderGuard", 3, 6, `c-${i}`);
    closeOne();
    for (let i = 0; i < 100; i++) recordScrub("safeText", 1, 2, `d-${i}`);
    closeOne();
    for (let i = 0; i < 100; i++) recordScrub("deepScrub", 1, 2, `e-${i}`);
    closeOne();

    // Every event delivered to every subscriber must be fully-formed —
    // never partial (e.g. missing source or matches: 0).
    for (const s of streams) {
      expect(s.length).toBeGreaterThan(0);
      expect(s.every(isWellFormed)).toBe(true);
    }
    // Buffer still bounded and well-formed after all the churn.
    const buf = getScrubEvents();
    expect(buf.length).toBeLessThanOrEqual(MAX_EVENTS);
    expect(buf.every(isWellFormed)).toBe(true);
    // Counters reflect the full recorded volume.
    const c = getScrubCounters();
    expect(c.safeText).toBe(100 * 1 + 100 * 1); // a + d
    expect(c.deepScrub).toBe(100 * 2 + 100 * 1); // b + e
    expect(c.renderGuard).toBe(100 * 3); // c
  });
});
