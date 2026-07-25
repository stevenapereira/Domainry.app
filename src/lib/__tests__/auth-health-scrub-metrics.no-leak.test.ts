/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getScrubEvents,
  getScrubCounters,
  resetScrubInstrumentation,
  subscribeScrub,
  type ScrubEvent,
} from "@/lib/auth-health-scrub-metrics";
import { deepScrub, safeText } from "@/lib/auth-health-scrub";
import { scrubNode } from "@/lib/auth-health-render-guard";

const TRICKY_URLS = [
  "https://example.com",
  "HTTP://EXAMPLE.COM/UPPER",
  "https://user:pass@auth.example.com:8443/path?token=abc#frag",
  "http://127.0.0.1:54321/admin",
  "https://[2001:db8::1]:443/v1/health",
  "https://xn--80akhbyknj4f.example/ünicode",
  "https://sub.deep.nested.example.co.uk/a/b/c?x=1&y=2",
  "https://example.com/path,with,commas.and-dots_and~tildes",
  "https://example.com/emoji/🚀/path",
  "https://a.test/one https://b.test/two",
  "prefix-https://glued.example.com/suffix",
  "text before https://mixed.example.com/x and after",
];

// A single regex to assert on. We check for the literal scheme prefix
// AND any hostname fragment we injected, so tests fail if either the
// scheme OR the recognisable host survives.
const BANNED = [
  /https?:\/\//i,
  /example\.com/i,
  /example\.co\.uk/i,
  /auth\.example\.com/i,
  /glued\.example\.com/i,
  /mixed\.example\.com/i,
  /nested\.example/i,
  /127\.0\.0\.1/,
  /2001:db8/i,
  /xn--/i,
  /a\.test/i,
  /b\.test/i,
];

function assertClean(label: string, payload: unknown) {
  const s = JSON.stringify(payload);
  for (const re of BANNED) {
    if (re.test(s)) {
      throw new Error(`[${label}] leaked ${re} in: ${s}`);
    }
  }
}

function scanAll(label: string, events: readonly ScrubEvent[], counters: unknown) {
  assertClean(`${label}:events`, events);
  assertClean(`${label}:counters`, counters);
  for (const e of events) {
    assertClean(`${label}:event.path`, e.path);
    // Numeric fields are numbers; guard anyway.
    expect(typeof e.matches).toBe("number");
    expect(typeof e.redactedChars).toBe("number");
    expect(typeof e.ts).toBe("number");
  }
}

describe("auth-health-scrub-metrics — no raw URLs are ever stored or emitted", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_ENABLE_AUTH_HEALTH_URLS", "false");
    resetScrubInstrumentation();
  });

  it("safeText: tricky URL patterns produce clean events + counters", () => {
    for (const url of TRICKY_URLS) safeText(url);
    scanAll("safeText", getScrubEvents(), getScrubCounters());
    expect(getScrubEvents().length).toBeGreaterThan(0);
  });

  it("deepScrub: tricky URLs in nested objects/arrays produce clean events + counters", () => {
    const payload = {
      probes: TRICKY_URLS.map((u, i) => ({
        id: i,
        note: `hit ${u} then done`,
        nested: { deeper: [u, { even: `see ${u}` }] },
      })),
      list: TRICKY_URLS,
    };
    deepScrub(payload);
    scanAll("deepScrub", getScrubEvents(), getScrubCounters());
    const evt = getScrubEvents().find((e) => e.source === "deepScrub");
    expect(evt).toBeTruthy();
    // Path hint must be a JSON path — never a URL substring.
    expect(evt!.path).toBeDefined();
    for (const re of BANNED) expect(evt!.path!).not.toMatch(re);
  });

  it("renderGuard: DOM text and attributes with tricky URLs produce clean events", () => {
    const root = document.createElement("div");
    // Text nodes.
    for (const u of TRICKY_URLS) {
      const p = document.createElement("p");
      p.textContent = `visit ${u} now`;
      root.appendChild(p);
    }
    // Attributes.
    const btn = document.createElement("button");
    btn.setAttribute("title", `open ${TRICKY_URLS[2]}`);
    btn.setAttribute("aria-label", `endpoint ${TRICKY_URLS[4]}`);
    btn.setAttribute("placeholder", `try ${TRICKY_URLS[7]}`);
    root.appendChild(btn);

    document.body.appendChild(root);
    scrubNode(root);
    scanAll("renderGuard", getScrubEvents(), getScrubCounters());
  });

  it("subscribers only receive sanitized events for tricky URLs", () => {
    const received: ScrubEvent[] = [];
    const unsub = subscribeScrub((e) => received.push(e));
    for (const u of TRICKY_URLS) safeText(u);
    deepScrub({ mix: TRICKY_URLS });
    unsub();
    assertClean("subscribers", received);
    expect(received.length).toBeGreaterThan(0);
  });

  it("resetScrubInstrumentation clears everything and leaves no residue", () => {
    for (const u of TRICKY_URLS) safeText(u);
    expect(getScrubEvents().length).toBeGreaterThan(0);
    resetScrubInstrumentation();
    expect(getScrubEvents()).toEqual([]);
    expect(getScrubCounters()).toEqual({ deepScrub: 0, safeText: 0, renderGuard: 0 });
    assertClean("post-reset", { events: getScrubEvents(), counters: getScrubCounters() });
  });

  it("ring buffer stays bounded and never contains raw URLs after overflow", () => {
    // MAX_EVENTS is 200; push more to force overflow.
    for (let i = 0; i < 300; i++) {
      safeText(`event-${i} https://leak-${i}.example.com/path?x=${i}`);
    }
    const events = getScrubEvents();
    expect(events.length).toBeLessThanOrEqual(200);
    assertClean("post-overflow", events);
    // Also assert no leaked-N host survives.
    expect(JSON.stringify(events)).not.toMatch(/leak-\d+\.example\.com/);
  });

  it("path hint is a JSON path, not a raw URL, even when keys contain url-shaped values", () => {
    deepScrub({
      "outer key": {
        "inner-key_with-dashes": "first https://one.example.com/a",
        arr: ["second https://two.example.com/b"],
      },
    });
    const evt = getScrubEvents().find((e) => e.source === "deepScrub")!;
    expect(evt.path).toBeDefined();
    // Path should reference a key, never a URL.
    for (const re of BANNED) expect(evt.path!).not.toMatch(re);
    expect(evt.path).toMatch(/outer key|inner-key_with-dashes|arr/);
  });
});
