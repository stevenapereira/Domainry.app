/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  recordScrub,
  getScrubEvents,
  getScrubCounters,
  resetScrubInstrumentation,
  subscribeScrub,
} from "@/lib/auth-health-scrub-metrics";
import { deepScrub, safeText } from "@/lib/auth-health-scrub";
import { scrubNode } from "@/lib/auth-health-render-guard";

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("scrub instrumentation", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "false");
    resetScrubInstrumentation();
  });

  it("records safeText redactions with match/char counts but no raw URL", async () => {
    safeText("visit https://example.com/x now");
    await flushMicrotasks();
    const events = getScrubEvents();
    expect(events.length).toBe(1);
    expect(events[0].source).toBe("safeText");
    expect(events[0].matches).toBe(1);
    expect(events[0].redactedChars).toBeGreaterThan(0);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("https://");
    expect(serialized).not.toContain("example.com");
  });

  it("records deepScrub with aggregated counts and a path hint (no URL)", async () => {
    deepScrub({
      a: { b: "hit https://one.test/p and https://two.test/q" },
      c: ["also https://three.test"],
    });
    await flushMicrotasks();
    const events = getScrubEvents();
    const deep = events.find((e) => e.source === "deepScrub")!;
    expect(deep).toBeTruthy();
    expect(deep.matches).toBe(3);
    expect(deep.path).toBeDefined();
    expect(deep.path).not.toMatch(/https?:\/\//);
    expect(getScrubCounters().deepScrub).toBe(3);
  });

  it("records renderGuard scrubs from DOM text and attributes", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p title="see https://a.test">go https://b.test now</p>`;
    document.body.appendChild(root);
    scrubNode(root);
    const events = getScrubEvents().filter((e) => e.source === "renderGuard");
    expect(events.length).toBe(1);
    expect(events[0].matches).toBe(2);
    expect(events[0].path).toBeDefined();
    expect(JSON.stringify(events)).not.toContain("https://");
  });

  it("does not record anything when URL exposure flag is enabled", async () => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "true");
    resetScrubInstrumentation();
    safeText("visit https://example.com");
    deepScrub({ x: "https://example.com" });
    const root = document.createElement("div");
    root.textContent = "https://example.com";
    scrubNode(root);
    await flushMicrotasks();
    expect(getScrubEvents()).toEqual([]);
    expect(getScrubCounters()).toEqual({ deepScrub: 0, safeText: 0, renderGuard: 0 });
  });

  it("does not record when no URL is present", async () => {
    safeText("no url here");
    deepScrub({ a: "plain", b: [1, 2, 3] });
    await flushMicrotasks();
    expect(getScrubEvents()).toEqual([]);
  });

  it("notifies subscribers with sanitized events", async () => {
    const seen: unknown[] = [];
    const unsub = subscribeScrub((e) => seen.push(e));
    safeText("go https://leak.test/x");
    await flushMicrotasks();
    unsub();
    expect(seen.length).toBe(1);
    expect(JSON.stringify(seen)).not.toContain("leak.test");
  });
});
