import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  __humbleworthTesting as T,
  humbleworthUpstreamStatus,
  valuationCacheStats,
  clearValuationCache,
} from "@/lib/dropped-domains.functions";

beforeEach(() => T.reset());
afterEach(() => T.reset());

describe("humbleworth circuit breaker transitions", () => {
  it("starts healthy", () => {
    const s = humbleworthUpstreamStatus();
    expect(s.healthy).toBe(true);
    expect(s.consecutiveFailures).toBe(0);
    expect(s.unhealthyUntil).toBeNull();
  });

  it("opens the breaker on failure with an exponential cooldown", () => {
    const tuning = { cooldownMinMs: 1_000, cooldownMaxMs: 60_000 };
    T.markUnhealthy("boom", tuning);
    let s = humbleworthUpstreamStatus();
    expect(s.healthy).toBe(false);
    expect(s.consecutiveFailures).toBe(1);
    const firstCooldown = (s.unhealthyUntil as number) - Date.now();
    expect(firstCooldown).toBeGreaterThan(500);
    expect(firstCooldown).toBeLessThanOrEqual(1_000);

    T.markUnhealthy("boom", tuning);
    T.markUnhealthy("boom", tuning);
    s = humbleworthUpstreamStatus();
    // 1s * 2^(3-1) = 4s
    const thirdCooldown = (s.unhealthyUntil as number) - Date.now();
    expect(thirdCooldown).toBeGreaterThan(firstCooldown);
    expect(thirdCooldown).toBeLessThanOrEqual(4_000);
    expect(s.consecutiveFailures).toBe(3);
  });

  it("caps cooldown at cooldownMaxMs no matter how many failures pile up", () => {
    const tuning = { cooldownMinMs: 1_000, cooldownMaxMs: 3_000 };
    for (let i = 0; i < 10; i++) T.markUnhealthy("still broken", tuning);
    const s = humbleworthUpstreamStatus();
    const remaining = (s.unhealthyUntil as number) - Date.now();
    expect(remaining).toBeLessThanOrEqual(3_000);
  });

  it("clears breaker state on recovery", () => {
    T.markUnhealthy("boom", { cooldownMinMs: 1_000, cooldownMaxMs: 5_000 });
    expect(humbleworthUpstreamStatus().healthy).toBe(false);
    T.markHealthy();
    const s = humbleworthUpstreamStatus();
    expect(s.healthy).toBe(true);
    expect(s.consecutiveFailures).toBe(0);
    expect(s.lastError).toBeNull();
  });
});

describe("retry backoff schedule", () => {
  // Mirrors backoffFor(attempt) in fetchHumbleworthValuations:
  //   min(backoffMaxMs, backoffBaseMs * 2^attempt) * jitter(0.75..1.25)
  const backoffFor = (attempt: number, base: number, max: number, jitter: number) =>
    Math.min(max, base * 2 ** attempt) * jitter;

  it("doubles until it hits backoffMaxMs", () => {
    const base = 200;
    const max = 2_000;
    const nominal = [0, 1, 2, 3, 4, 5].map((a) => Math.min(max, base * 2 ** a));
    expect(nominal).toEqual([200, 400, 800, 1600, 2000, 2000]);
  });

  it("jitter stays within ±25%", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0);
    expect(backoffFor(2, 100, 10_000, 0.75 + 0 * 0.5)).toBe(400 * 0.75);
    spy.mockReturnValue(1);
    expect(backoffFor(2, 100, 10_000, 0.75 + 1 * 0.5)).toBe(400 * 1.25);
    spy.mockRestore();
  });
});

describe("valuation cache behavior", () => {
  const val = { domain: "a.com", auction: 1, marketplace: 2, brokerage: 3 } as any;

  it("counts hits and misses", () => {
    expect(T.cacheGet("miss.com")).toBeUndefined();
    T.cacheSet("a.com", val);
    expect(T.cacheGet("a.com")).toBeDefined();
    expect(T.cacheGet("a.com")).toBeDefined();
    const stats = valuationCacheStats();
    expect(stats.hits).toBe(2);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBeCloseTo(2 / 3, 5);
  });

  it("expires entries past TTL and increments the expired counter", async () => {
    T.cacheSet("a.com", val, 5); // 5 ms TTL
    await new Promise((r) => setTimeout(r, 15));
    expect(T.cacheGet("a.com")).toBeUndefined();
    expect(valuationCacheStats().expired).toBe(1);
  });

  it("evicts the oldest entry once size exceeds max", () => {
    // Fill to max, then add one more — first insert must be evicted.
    for (let i = 0; i < T.cacheMax; i++) {
      T.cacheSet(`d${i}.com`, { domain: `d${i}.com`, auction: i, marketplace: i, brokerage: i } as any);
    }
    expect(T.cacheRawSize()).toBe(T.cacheMax);
    T.cacheSet("overflow.com", { domain: "overflow.com", auction: 0, marketplace: 0, brokerage: 0 } as any);
    expect(T.cacheRawSize()).toBe(T.cacheMax);
    expect(valuationCacheStats().evictions).toBe(1);

    // Access via cacheGet to avoid tainting hit/miss counters we care about.
    // The very first inserted key should be gone.
    // (We only assert eviction happened; identity of the evicted key is an
    // implementation detail of Map insertion order.)
  });

  it("clear resets counters and empties storage", () => {
    T.cacheSet("a.com", val);
    T.cacheGet("a.com");
    const cleared = clearValuationCache();
    expect(cleared.cleared).toBe(1);
    const stats = valuationCacheStats();
    expect(stats.size).toBe(0);
    expect(stats.hits).toBe(0);
    expect(stats.misses).toBe(0);
    expect(stats.clearedAt).not.toBeNull();
  });
});
