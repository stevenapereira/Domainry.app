import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  __rdapBreakerInternals as B,
  resetRdapEndpointBreaker,
  getRdapEndpointHealthSnapshot,
} from "@/lib/dropped-domains.server";

const {
  markEndpointUnhealthy,
  markEndpointHealthy,
  tickBreakerState,
  endpointIsCoolingDown,
  computeBackoffMs,
  getOrInitHealth,
  constants: { CB_FAILURE_THRESHOLD, CB_BASE_COOLDOWN_MS, CB_MAX_COOLDOWN_MS, CB_JITTER_RATIO },
} = B;

const endpoint = { key: "test://ep-1", url: "https://example.test/rdap/", weight: 1, source: "iana" as const };
const failArgs = ["network", "timeout"] as const;

describe("RDAP circuit breaker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-17T12:00:00.000Z"));
    resetRdapEndpointBreaker();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetRdapEndpointBreaker();
    vi.restoreAllMocks();
  });

  describe("state transitions", () => {
    it("stays CLOSED below the failure threshold", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD - 1; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const state = getOrInitHealth(endpoint.key);
      expect(state.state).toBe("closed");
      expect(endpointIsCoolingDown(endpoint)).toBe(false);
    });

    it("trips CLOSED → OPEN on the Nth consecutive failure", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const state = getOrInitHealth(endpoint.key);
      expect(state.state).toBe("open");
      expect(state.unhealthyUntil).toBeGreaterThan(Date.now());
      expect(endpointIsCoolingDown(endpoint)).toBe(true);
    });

    it("OPEN → HALF_OPEN once the cooldown elapses via tickBreakerState", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const before = getOrInitHealth(endpoint.key);
      expect(before.state).toBe("open");
      vi.setSystemTime(new Date(before.unhealthyUntil + 1));
      tickBreakerState(endpoint);
      const after = getOrInitHealth(endpoint.key);
      expect(after.state).toBe("half-open");
      // HALF_OPEN allows the probe through; it is not "cooling down".
      expect(endpointIsCoolingDown(endpoint)).toBe(false);
    });

    it("HALF_OPEN → CLOSED on a successful probe (recovery)", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const opened = getOrInitHealth(endpoint.key);
      vi.setSystemTime(new Date(opened.unhealthyUntil + 1));
      tickBreakerState(endpoint);
      expect(getOrInitHealth(endpoint.key).state).toBe("half-open");

      markEndpointHealthy(endpoint);
      const closed = getOrInitHealth(endpoint.key);
      expect(closed.state).toBe("closed");
      expect(closed.consecutiveFailures).toBe(0);
      expect(closed.unhealthyUntil).toBe(0);
      expect(closed.totalSuccesses).toBe(1);
    });

    it("HALF_OPEN → OPEN with a longer cooldown when the probe fails", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const firstOpen = getOrInitHealth(endpoint.key);
      const firstCooldown = firstOpen.unhealthyUntil - Date.now();

      vi.setSystemTime(new Date(firstOpen.unhealthyUntil + 1));
      tickBreakerState(endpoint);
      expect(getOrInitHealth(endpoint.key).state).toBe("half-open");

      // Force deterministic backoff (no jitter) so we can compare cooldowns.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      markEndpointUnhealthy(endpoint, ...failArgs);
      const reopened = getOrInitHealth(endpoint.key);
      expect(reopened.state).toBe("open");
      const secondCooldown = reopened.unhealthyUntil - Date.now();
      expect(secondCooldown).toBeGreaterThan(firstCooldown);
    });

    it("resets to CLOSED after markEndpointHealthy from any state", () => {
      markEndpointUnhealthy(endpoint, ...failArgs);
      markEndpointHealthy(endpoint);
      const state = getOrInitHealth(endpoint.key);
      expect(state.state).toBe("closed");
      expect(state.consecutiveFailures).toBe(0);
    });
  });

  describe("exponential backoff with jitter", () => {
    it("returns at least CB_BASE_COOLDOWN_MS at the threshold", () => {
      vi.spyOn(Math, "random").mockReturnValue(0); // jitter = -25%
      const ms = computeBackoffMs(CB_FAILURE_THRESHOLD);
      expect(ms).toBeGreaterThanOrEqual(CB_BASE_COOLDOWN_MS);
    });

    it("doubles the base cooldown per failure beyond the threshold", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5); // jitter = 0
      const one = computeBackoffMs(CB_FAILURE_THRESHOLD);
      const two = computeBackoffMs(CB_FAILURE_THRESHOLD + 1);
      const three = computeBackoffMs(CB_FAILURE_THRESHOLD + 2);
      expect(one).toBe(CB_BASE_COOLDOWN_MS);
      expect(two).toBe(CB_BASE_COOLDOWN_MS * 2);
      expect(three).toBe(CB_BASE_COOLDOWN_MS * 4);
    });

    it("caps at CB_MAX_COOLDOWN_MS", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const ms = computeBackoffMs(CB_FAILURE_THRESHOLD + 30);
      expect(ms).toBe(CB_MAX_COOLDOWN_MS);
    });

    it("applies +/- CB_JITTER_RATIO of jitter around the capped base", () => {
      const failures = CB_FAILURE_THRESHOLD + 2; // capped = base * 4
      const capped = CB_BASE_COOLDOWN_MS * 4;
      const maxJitter = capped * CB_JITTER_RATIO;

      const samples: number[] = [];
      let orig = 0;
      vi.spyOn(Math, "random").mockImplementation(() => {
        // Cycle deterministically through the [0, 1) range.
        orig = (orig + 0.137) % 1;
        return orig;
      });
      for (let i = 0; i < 200; i += 1) samples.push(computeBackoffMs(failures));

      for (const s of samples) {
        expect(s).toBeGreaterThanOrEqual(CB_BASE_COOLDOWN_MS);
        expect(s).toBeLessThanOrEqual(capped + maxJitter + 1);
        expect(s).toBeGreaterThanOrEqual(Math.max(CB_BASE_COOLDOWN_MS, capped - maxJitter) - 1);
      }
      // Jitter should actually vary: not every sample identical.
      expect(new Set(samples).size).toBeGreaterThan(5);
    });

    it("honours Retry-After when provided, clamped between base and max", () => {
      expect(computeBackoffMs(1, 1_000)).toBe(CB_BASE_COOLDOWN_MS); // below base → clamped up
      expect(computeBackoffMs(1, CB_BASE_COOLDOWN_MS * 3)).toBe(CB_BASE_COOLDOWN_MS * 3);
      expect(computeBackoffMs(1, CB_MAX_COOLDOWN_MS * 10)).toBe(CB_MAX_COOLDOWN_MS);
    });
  });

  describe("failure classification & health snapshot", () => {
    it("counts totalFailures/totalSuccesses across cycles", () => {
      markEndpointUnhealthy(endpoint, ...failArgs);
      markEndpointUnhealthy(endpoint, ...failArgs);
      markEndpointHealthy(endpoint);
      markEndpointUnhealthy(endpoint, ...failArgs);
      const state = getOrInitHealth(endpoint.key);
      expect(state.totalFailures).toBe(3);
      expect(state.totalSuccesses).toBe(1);
    });

    it("exposes retryInMs for OPEN endpoints in the admin snapshot", () => {
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, ...failArgs);
      }
      const snap = getRdapEndpointHealthSnapshot().find((r) => r.key === endpoint.key);
      expect(snap).toBeTruthy();
      expect(snap!.state).toBe("open");
      expect(snap!.retryInMs).toBeGreaterThan(0);
    });

    it("simulated RDAP failure loop: 3 failures → open, wait → half-open probe → close", () => {
      // Simulate: RDAP returns 503 three times, then succeeds on probe.
      for (let i = 0; i < CB_FAILURE_THRESHOLD; i += 1) {
        markEndpointUnhealthy(endpoint, "server error", "503");
      }
      expect(getOrInitHealth(endpoint.key).state).toBe("open");

      // Fast-forward past cooldown.
      const st = getOrInitHealth(endpoint.key);
      vi.setSystemTime(new Date(st.unhealthyUntil + 500));
      tickBreakerState(endpoint);
      expect(getOrInitHealth(endpoint.key).state).toBe("half-open");

      // Probe succeeds — breaker closes.
      markEndpointHealthy(endpoint);
      expect(getOrInitHealth(endpoint.key).state).toBe("closed");
    });
  });
});
